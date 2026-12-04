from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from email import policy
from email.parser import BytesParser
from io import BytesIO
import json
import os
from pathlib import Path
import smtplib
import sqlite3
import subprocess
import sys
from tempfile import TemporaryDirectory
import time
import unittest
from unittest.mock import patch
from urllib.parse import urlencode
from uuid import uuid4

from server.contact.app import MAX_BYTES, Settings, create_app, from_env
from server.contact.store import MAX_ATTEMPTS, RETRY_DELAYS, SWEEP_RESERVE, Store
from server.contact.validation import OPTIONS, validate
from server.contact.worker import SMTP, TO, build_message, deliver, run_once

ORIGIN = "https://dev.lxst.online"
VERSION = OPTIONS["policyVersion"]


class ContactTests(unittest.TestCase):
    def setUp(self):
        self.temp = TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name) / "test.sqlite3"
        self.store = Store(self.path, per_ip=40)
        self.now = 1800000000
        self.settings = Settings(ORIGIN, "synthetic-test-secret-" * 3, VERSION, True)
        self.app = create_app(self.store, self.settings, clock=lambda:self.now)

    def valid(self, **overrides):
        return dict(name="Мария", contact_method="email", contact_value="maria@example.test",
                    consent=True, consent_version=VERSION, message="Нужен сайт", project_types=["website","landing"],
                    ) | overrides

    def send(self, data=None, *, content_type="application/json", headers=None, raw=None, app=None):
        if raw is None:
            data = self.valid() if data is None else data
            raw = (json.dumps(data, ensure_ascii=False) if content_type == "application/json"
                   else urlencode(data, doseq=True)).encode()
        env = dict(PATH_INFO="/api/contact", REQUEST_METHOD="POST", HTTP_ORIGIN=ORIGIN, REMOTE_ADDR="127.0.0.1",
                   HTTP_X_CONTACT_CLIENT="192.0.2.3", CONTENT_TYPE=content_type, CONTENT_LENGTH=str(len(raw)))
        env.update(headers or {})
        env["wsgi.input"] = BytesIO(raw)
        result = []
        output = b"".join((app or self.app)(env, lambda code, pairs:result.extend([int(code.split()[0]),dict(pairs)])))
        return *result, json.loads(output) if content_type == "application/json" else output.decode()

    def rows(self):
        with closing(sqlite3.connect(self.path)) as db:
            db.row_factory = sqlite3.Row
            return [dict(row) for row in db.execute("SELECT * FROM requests")]

    def test_valid_unicode_and_optional(self):
        status, _, reply = self.send()
        self.assertEqual(status,201)
        record, = self.rows()
        self.assertEqual(record["id"],reply["id"])
        self.assertEqual(record["consent"],1)
        self.assertEqual(record["consent_version"],VERSION)
        fields = json.loads(record["payload"])
        self.assertEqual(fields["name"],"Мария")
        self.assertEqual(fields["company"],"")
        self.assertEqual(fields["project_types"],["landing","website"])

    def test_telegram_and_invalid_values(self):
        for value in ("@ValidName","ValidName","https://t.me/ValidName/","t.me/ValidName"):
            data,errors=validate(self.valid(contact_method="telegram",contact_value=value),VERSION)
            self.assertFalse(errors)
            self.assertEqual(data["contact_value"],"@validname")
        for value in ("@ab","https://t.me/+Private", "https://t.me.evil.test/validname", "https://t.me/validname?q=1",
                      "https://t.me:443/validname","t.me/share","https://t.me/validname/9","@validname\nBcc:spam"):
            self.assertEqual(self.send(self.valid(contact_method="telegram",contact_value=value))[0],422)
        for value in ("bad","me@me","a..b@example.test","me@example.test\r\nBcc:bad@example.test"):
            self.assertEqual(self.send(self.valid(contact_value=value))[0],422)

    def test_missing_fields_and_consent(self):
        status, _, data = self.send({})
        self.assertEqual(status,422)
        self.assertTrue({"name","contact_value","project_types","consent","message"} <= set(data["errors"]))
        self.assertEqual(self.send(self.valid(consent=False))[0],422)
        self.assertEqual(self.send(self.valid(consent=1))[0],422)
        self.assertEqual(self.send(self.valid(consent_version="other"))[0],422)
        self.assertEqual(self.send(self.valid(project_types=["undefined"]))[0],422)
        self.assertEqual(self.send(self.valid(budget=[]))[0],422)
        self.assertEqual(self.rows(), [])

    def test_public_intake_is_closed_with_draft_documents(self):
        env = {
            "CONTACT_DB": str(self.path), "CONTACT_ORIGIN": ORIGIN,
            "CONTACT_HMAC_SECRET": self.settings.salt, "CONTACT_POLICY_VERSION": VERSION,
            "CONTACT_ACCEPTING": "0",
        }
        with patch.dict(os.environ, env, clear=True), patch.dict(OPTIONS, {"documentsApproved": False}):
            closed = from_env()
            self.assertEqual(self.send(app=closed)[0], 503)
            code, _, html = self.send(self.valid(consent="yes"),
                                      content_type="application/x-www-form-urlencoded", app=closed)
            self.assertEqual(code, 503)
            self.assertNotIn("<form", html)
            self.assertNotIn("maria@example.test", html)
            self.assertEqual(self.rows(), [])
            os.environ["CONTACT_ACCEPTING"] = "1"
            with self.assertRaises(RuntimeError):
                from_env()
            with patch.dict(OPTIONS, {"documentsApproved": True}):
                self.assertEqual(self.send(app=from_env())[0], 201)
                os.environ["CONTACT_POLICY_VERSION"] = "stale"
                with self.assertRaises(RuntimeError):
                    from_env()

    def test_length_origin_honeypot(self):
        self.assertEqual(self.send(self.valid(message="a"*4001))[0],422)
        self.assertEqual(self.send(self.valid(name="😀"*51))[0],422)
        self.assertEqual(self.send(raw=b" "*(MAX_BYTES+1))[0],413)
        self.assertEqual(self.send(headers={"HTTP_ORIGIN":"https://evil.test"})[0],403)
        self.assertEqual(self.send(headers={"HTTP_ORIGIN":"null","HTTP_REFERER":ORIGIN+"/"})[0],403)
        self.assertEqual(self.send(headers={"REMOTE_ADDR":"192.0.2.44"})[0],403)
        self.assertEqual(self.send(self.valid(website_confirm="spam"))[0],400)
        self.assertEqual(len(self.rows()),0)

    def test_rate_queue_and_global(self):
        store=Store(self.path,per_ip=2,global_limit=2,queue_limit=3)
        app=create_app(store,self.settings,clock=lambda:self.now)
        self.assertEqual(self.send(self.valid(name="1"),app=app)[0],201)
        self.assertEqual(self.send(self.valid(name="2"),app=app)[0],201)
        self.assertEqual(self.send(self.valid(name="3"),app=app)[0],429)
        self.assertEqual(self.send(self.valid(name="3"),app=app,headers={"HTTP_X_CONTACT_CLIENT":"192.0.2.4"})[0],429)
        self.now+=120
        self.assertEqual(self.send(self.valid(name="3"),app=app)[0],201)
        self.assertEqual(self.send(self.valid(name="4"),app=app)[0],503)

    def test_idempotency_concurrent_and_conflict(self):
        data=self.valid(submission_id=str(uuid4()))
        with ThreadPoolExecutor(max_workers=8) as pool:
            result=list(pool.map(lambda _: self.send(data),range(8)))
        self.assertEqual(sum(r[0]==201 for r in result),1)
        self.assertEqual(len({r[2]["id"] for r in result}),1)
        self.assertEqual(self.send(data | {"message":"new"})[0],409)
        self.assertEqual(len(self.rows()),1)

    def test_native_results_retain_and_escape_values(self):
        content="application/x-www-form-urlencoded"
        data = self.valid(consent="yes", message="</textarea><script>alert(1)</script>")
        code,headers,html = self.send(data | {"name":""}, content_type=content)
        self.assertEqual(code,422)
        self.assertIn('form-action',headers["Content-Security-Policy"])
        self.assertNotIn("<script>",html)
        self.assertIn("&lt;script&gt;",html)
        self.assertIn('href="/contact-consent/"', html)
        code,_,html=self.send(data,content_type=content)
        self.assertEqual(code,201)
        self.assertIn("Заявка принята",html)
        self.assertEqual(self.send(data,content_type=content)[0],200)

    def test_sql_injection_and_sqlite_failure(self):
        self.assertEqual(self.send(self.valid(name="Robert'); DROP TABLE requests; --"))[0],201)
        with closing(sqlite3.connect(self.path)) as db:
            db.execute("DROP TABLE requests")
        self.assertEqual(self.send(self.valid(name="Другое имя"))[0],503)

    def test_mail_reply_to_and_configured_envelope(self):
        self.send(self.valid())
        item,=self.rows()
        msg=BytesParser(policy=policy.default).parsebytes(build_message(item,"sender@example.test","full").as_bytes())
        self.assertEqual(str(msg["reply-to"]),"maria@example.test")
        self.assertEqual(str(msg["To"]),TO)
        self.assertIn("— #"+item["id"],str(msg["Subject"]))
        self.assertIn("Компания: Не указано",msg.get_content())
        self.send(self.valid(contact_method="telegram",contact_value="@validname"))
        self.assertIsNone(build_message(self.rows()[1],"sender@example.test","full")["Reply-To"])

        notice = build_message(item, "sender@example.test", "notification-only")
        self.assertEqual(notice.as_bytes(), build_message({}, "sender@example.test", "notification-only").as_bytes())
        self.assertIsNone(notice["Reply-To"])
        self.assertIsNone(notice["Message-ID"])
        self.assertEqual(notice["Subject"], "[LXST / DEV] Новая заявка")
        self.assertEqual(notice.get_content().strip(), "Поступила новая заявка.")
        self.assertNotIn(item["id"], notice.get_content())
        self.assertNotIn("maria@example.test", notice.get_content())

        sequence=[]
        class SMTPDouble:
            def __init__(self, _host, _port, timeout): sequence.append(timeout)
            def __enter__(self): return self
            def __exit__(self, *_): pass
            def ehlo(self): sequence.append("ehlo")
            def starttls(self, *, context): sequence.append(context.check_hostname)
            def login(self, user, _password): sequence.append(user)
            def send_message(self, _msg, *, from_addr, to_addrs): sequence.append((from_addr,to_addrs))
        deliver(item,SMTP("smtp.example.test",587,"sender@example.test","synthetic"),"full",smtp_factory=SMTPDouble)
        self.assertEqual(sequence,[15,"ehlo",True,"ehlo","sender@example.test",("sender@example.test",[TO])])

    def test_retries_timeout_restart_recovery_and_cleanup(self):
        self.send()
        def unavailable(_): raise smtplib.SMTPServerDisconnected("private info")
        self.assertTrue(run_once(self.store,unavailable,clock=lambda:self.now))
        item,=self.rows()
        self.assertEqual(item["status"],"queued")
        self.assertEqual(item["error"],"smtp-rejected-or-uncertain")
        self.assertNotIn("private info",item["error"])
        self.assertEqual(item["next_try"],self.now+RETRY_DELAYS[0])
        self.assertFalse(run_once(self.store,unavailable,clock=lambda:self.now))
        restarted=Store(self.path, retention_days=30)
        self.now+=RETRY_DELAYS[0]
        def timeout(_): raise TimeoutError("private info")
        self.assertTrue(run_once(restarted,timeout,clock=lambda:self.now))
        self.assertEqual(self.rows()[0]["error"],"smtp-timeout")
        self.now+=RETRY_DELAYS[1]
        delivered=[]
        self.assertTrue(run_once(restarted,delivered.append,clock=lambda:self.now))
        self.assertEqual(len(delivered),1)
        self.assertEqual(restarted.counts(),{"sent":1})
        self.assertEqual(restarted.cleanup(self.now+30*86400),1)
        self.assertEqual(self.rows(),[])

    def test_retention_cutoff_and_event(self):
        with self.assertRaises(ValueError):
            Store(self.path, retention_days=91)
        _, _, reply = self.send()
        deadline = self.now + 90 * 86400
        self.assertIsNone(self.store.claim(deadline - SWEEP_RESERVE))
        self.assertIsNone(self.store.get(reply["id"], deadline))
        self.assertEqual(self.store.recent(deadline, 20), [])
        self.assertEqual(self.store.cleanup(deadline - SWEEP_RESERVE - 1), 0)
        swept_at = deadline - SWEEP_RESERVE
        self.assertEqual(self.store.cleanup(swept_at), 1)
        self.assertEqual(self.store.cleanup(deadline), 0)
        self.assertEqual(self.store.deletion_events(swept_at), [
            {"request_id": reply["id"], "deleted_at": swept_at, "reason": "retention"},
        ])

    def test_admin_requires_confirmation_and_protects_active_delivery(self):
        self.now = int(time.time())
        _, _, reply = self.send()
        request_id = reply["id"]
        env = dict(os.environ, CONTACT_DB=str(self.path), CONTACT_RETENTION_DAYS="90")

        def admin(*args):
            return subprocess.run([sys.executable, "-X", "utf8", "-m", "server.contact.admin", *args],
                                  env=env, capture_output=True, encoding="utf-8", check=False)

        self.assertNotIn("payload", json.loads(admin("list").stdout)[0])
        self.assertEqual(json.loads(admin("show", request_id).stdout)["payload"]["name"], "Мария")
        self.assertEqual(admin("delete", request_id, "--reason", "withdrawal").returncode, 2)
        self.assertEqual(admin("delete", request_id, "--confirm", "0" * 32,
                               "--reason", "withdrawal").returncode, 2)
        deletion = ("delete", request_id, "--confirm", request_id, "--reason", "withdrawal")
        record = self.store.claim(self.now)
        self.assertIn("Delivery in progress", admin(*deletion).stderr)
        self.store.complete(record, self.now)
        self.assertEqual(admin(*deletion).returncode, 0)
        self.assertEqual(admin("show", request_id).returncode, 1)
        self.assertEqual(admin(*deletion).returncode, 1)
        event, = json.loads(admin("deletion-log", "--since", str(self.now)).stdout)
        self.assertEqual(event["request_id"], request_id)
        self.assertEqual(event["reason"], "withdrawal")
        self.assertEqual(self.rows(), [])

    def test_capped_retries_and_lease(self):
        self.send()
        record=self.store.claim(self.now)
        self.assertIsNone(self.store.claim(self.now))
        self.now+=600
        for attempt in range(2,MAX_ATTEMPTS+1):
            record=self.store.claim(self.now)
            self.assertEqual(record["attempts"],attempt)
            self.store.complete(record,self.now,"smtp-timeout")
            self.now+=7201
        self.assertIsNone(self.store.claim(self.now))
        self.assertEqual(self.store.counts(),{"failed":1})


if __name__ == "__main__":
    unittest.main()
