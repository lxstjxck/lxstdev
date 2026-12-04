"""SMTP transport and retry worker. Never logs a message or recipient."""
import argparse
from dataclasses import dataclass
from datetime import datetime, timezone
from email.message import EmailMessage
import json
import logging
import os
import smtplib
import ssl
import time

from .store import configured_store
from .validation import OPTIONS, email_valid

TO = "lxstjack@gmail.com"
TIMEOUT = 15
LOG = logging.getLogger(__name__)


@dataclass(frozen=True)
class SMTP:
    host: str
    port: int
    user: str
    password: str


def build_message(record, sender, mode):
    email = EmailMessage()
    email["From"] = sender
    email["To"] = TO
    if mode == "notification-only":
        email["Subject"] = "[LXST / DEV] Новая заявка"
        email.set_content("На сайте LXST / DEV поступила новая заявка. Откройте её на сервере.")
        return email
    if mode != "full":
        raise ValueError("Invalid contact delivery mode")

    data = json.loads(record["payload"])
    email["Subject"] = f'[LXST / DEV] Новая заявка — #{record["id"]}'
    email["Message-ID"] = f'<{record["id"]}@dev.lxst.online>'
    if data["contact_method"] == "email" and email_valid(data["contact_value"]):
        email["Reply-To"] = data["contact_value"]
    rows = [
        ("Номер заявки", record["id"]),
        ("Дата", datetime.fromtimestamp(record["created"], timezone.utc).isoformat()),
        ("Имя", data["name"]),
        ("Способ связи", "Email" if data["contact_method"] == "email" else "Telegram"),
        ("Контакт", data["contact_value"]),
        ("Компания", data["company"]),
        ("Тип разработки", ", ".join(OPTIONS["projectTypes"][key] for key in data["project_types"])),
        ("Описание задачи", data["message"]),
        ("Сайт и референсы", data["references"]),
        ("Бюджет", OPTIONS["budgets"].get(data["budget"])),
        ("Сроки", OPTIONS["deadlines"].get(data["deadline"])),
    ]
    email.set_content("Новая заявка с dev.lxst.online\n\n"
                      + "\n".join(f"{label}: {value or 'Не указано'}" for label,value in rows), charset="utf-8")
    return email


def deliver(record, settings, mode, *, smtp_factory=smtplib.SMTP):
    email = build_message(record, settings.user, mode)
    with smtp_factory(settings.host, settings.port, timeout=TIMEOUT) as client:
        client.ehlo()
        client.starttls(context=ssl.create_default_context())
        client.ehlo()
        client.login(settings.user, settings.password)
        client.send_message(email, from_addr=settings.user, to_addrs=[TO])


def run_once(store, send, *, clock=time.time):
    record = store.claim(int(clock()))
    if record is None:
        return False
    error = None
    try:
        send(record)
    except TimeoutError:
        error = "smtp-timeout"
    except ssl.SSLError:
        error = "smtp-tls"
    except smtplib.SMTPAuthenticationError:
        error = "smtp-auth"
    except smtplib.SMTPException:
        error = "smtp-rejected-or-uncertain"
    except OSError:
        error = "smtp-network-or-uncertain"
    store.complete(record, int(clock()), error)
    LOG.info("contact id=%s attempt=%d result=%s", record["id"], record["attempts"], error or "smtp-accepted")
    return True


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=("serve", "status", "cleanup"))
    args = parser.parse_args()
    store = configured_store()
    if args.command == "status":
        print(json.dumps(store.counts(), sort_keys=True))
        return
    if args.command == "cleanup":
        print(store.cleanup(int(time.time())))
        return
    mode = os.environ.get("CONTACT_DELIVERY_MODE", "disabled")
    if mode not in {"disabled", "notification-only", "full"}:
        raise RuntimeError("Invalid contact delivery mode")
    if mode != "disabled":
        config = SMTP(os.environ["SMTP_HOST"], int(os.environ["SMTP_PORT"]), os.environ["SMTP_USER"],
                      os.environ["SMTP_PASSWORD"])
        if (os.environ["SMTP_SECURITY"] != "starttls" or not email_valid(config.user) or not config.password
                or os.environ["CONTACT_TO"] != TO):
            raise RuntimeError("Invalid SMTP configuration")
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    clean_at = 0
    while True:
        now = int(time.time())
        if now >= clean_at:
            store.cleanup(now)
            clean_at = now + 60
        if mode == "disabled" or not run_once(store, lambda record: deliver(record, config, mode)):
            time.sleep(15)


if __name__ == "__main__":
    main()
