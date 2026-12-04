"""WSGI endpoint. Production runs under Gunicorn, separately from Astro."""
from dataclasses import dataclass
from hashlib import sha256
import hmac
from html import escape
from ipaddress import ip_address
import json
import os
import sqlite3
import time
from urllib.parse import parse_qs, urlsplit
from uuid import UUID, uuid4

from .store import Refused, configured_store
from .validation import ACCEPTED_KEYS, LIMITS, OPTIONS, validate

MAX_BYTES = 48 * 1024
SUCCESS = "Заявка принята. Я свяжусь с вами по указанным контактам."
MESSAGES = {
    "invalid": "Проверьте заполнение формы.",
    "rate": "Слишком много попыток. Попробуйте позже.",
    "queue": "Приём заявок временно недоступен. Попробуйте позже.",
    "unavailable": "Приём заявок временно недоступен. Попробуйте позже.",
    "body": "Не удалось прочитать заявку.",
    "size": "Заявка превышает допустимый размер.",
    "origin": "Откройте форму на сайте LXST Dev и повторите отправку.",
    "conflict": "Данные повторной отправки отличаются. Сверьте заявку и повторите отправку.",
    "media": "Формат заявки не поддерживается.",
}
STATUS = {200:"OK",201:"Created",400:"Bad Request",403:"Forbidden",404:"Not Found",405:"Method Not Allowed",
          409:"Conflict",413:"Content Too Large",415:"Unsupported Media Type",422:"Unprocessable Content",
          429:"Too Many Requests",503:"Service Unavailable"}


@dataclass(frozen=True)
class Settings:
    origin: str
    salt: str
    policy: str
    accepting: bool = False


def origin_allowed(env, origin):
    supplied = env.get("HTTP_ORIGIN")
    if env.get("HTTP_SEC_FETCH_SITE") == "cross-site":
        return False
    if supplied is not None:
        return supplied == origin
    try:
        ref = urlsplit(env.get("HTTP_REFERER", ""))
        return f"{ref.scheme}://{ref.netloc}" == origin and bool(ref.netloc)
    except ValueError:
        return False


def client_scope(env, salt):
    try:
        peer = ip_address(env.get("REMOTE_ADDR", ""))
        if not peer.is_loopback:
            raise ValueError
        addr = ip_address(env.get("HTTP_X_CONTACT_CLIENT", str(peer)))
    except ValueError as exc:
        raise Refused(403, "origin") from exc
    return signed(salt, "ip:" + str(addr))


def signed(salt, value):
    return hmac.new(salt.encode("utf-8"), value.encode("utf-8"), sha256).hexdigest()


def read_body(env, media):
    length = env.get("CONTENT_LENGTH", "")
    if not length.isascii() or not length.isdecimal():
        raise Refused(400, "body")
    if len(length) > 6 or int(length) > MAX_BYTES:
        raise Refused(413, "size")
    count = int(length)
    body = env["wsgi.input"].read(count)
    if len(body) != count:
        raise Refused(400, "body")
    try:
        text = body.decode("utf-8")
        if media == "application/json":
            data = json.loads(text)
        elif media == "application/x-www-form-urlencoded":
            values = parse_qs(text, keep_blank_values=True, max_num_fields=32, encoding="utf-8", errors="strict")
            if any(len(entries) != 1 for key, entries in values.items() if key != "project_types"):
                raise ValueError
            data = {key: entries if key == "project_types" else entries[0] for key, entries in values.items()}
        else:
            raise Refused(415, "media")
        if not isinstance(data, dict) or set(data) - ACCEPTED_KEYS:
            raise ValueError
    except (ValueError, RecursionError) as exc:
        raise Refused(400, "body") from exc
    return data


def retry_form(values, version):
    def field(name, label, element="input"):
        limit = LIMITS[name]
        value = values.get(name, "")
        value = escape(value[:limit], quote=True) if isinstance(value, str) else ""
        required = " required" if name in {"name", "contact_value", "message"} else ""
        attr = f' name="{name}" maxlength="{limit}"{required}'
        control = f'<textarea{attr}>{value}</textarea>' if element == "textarea" else f'<input{attr} value="{value}">'
        return f'<p><label>{label} {control}</label></p>'

    method = values.get("contact_method")
    types = values.get("project_types", [])
    types = types if isinstance(types, list) else []
    radios = "".join(f'<label><input type="radio" name="contact_method" value="{key}"'
                     f'{" checked" if key == method else ""} required>{label}</label>'
                     for key, label in (("email", "Email"), ("telegram", "Telegram")))
    boxes = "".join(f'<label><input type="checkbox" name="project_types" value="{key}"'
                    f'{" checked" if key in types else ""}>{escape(label)}</label>'
                    for key,label in OPTIONS["projectTypes"].items())
    def select(key, label, options):
        choices = "".join(f'<option value="{option}"{" selected" if option == values.get(key) else ""}>'
                          f'{escape(title)}</option>' for option,title in options.items())
        return f'<p><label>{label}<select name="{key}"><option value="">Не указано</option>{choices}</select></label></p>'

    submission_id = values.get("submission_id", "")
    try:
        submission_id = str(UUID(submission_id)) if submission_id else ""
    except (TypeError, ValueError, AttributeError):
        submission_id = ""
    return (
        '<form method="post" action="/api/contact">'
        + field("name", "Как к вам обращаться?")
        + '<fieldset><legend>Как с вами связаться?</legend>' + radios
        + field("contact_value", "Email или публичный Telegram") + '</fieldset>'
        + field("company", "Компания или проект")
        + '<fieldset><legend>Что необходимо разработать?</legend>' + boxes + '</fieldset>'
        + field("message", "Расскажите о вашей задаче", "textarea")
        + field("references", "Сайт и референсы", "textarea")
        + select("budget", "Бюджет", OPTIONS["budgets"])
        + select("deadline", "Сроки", OPTIONS["deadlines"])
        + f'<input type="hidden" name="consent_version" value="{escape(version)}">'
        + f'<input type="hidden" name="submission_id" value="{submission_id}">'
        + '<p><input id="contact-consent" type="checkbox" name="consent" value="yes" required '
          'aria-labelledby="contact-consent-label contact-consent-link"> '
          '<label for="contact-consent" id="contact-consent-label">Я даю</label> '
          '<a id="contact-consent-link" href="/contact-consent/">согласие на обработку персональных данных</a></p>'
          '<button type="submit">Отправить заявку</button></form>'
    )


def response(start, status, data, *, as_json=True, retry=0, values=None, version=""):
    if as_json:
        content = json.dumps(data, ensure_ascii=False)
        media = "application/json"
    else:
        message = escape(data.get("message", MESSAGES.get(data.get("code"), "Ошибка приёма заявки.")))
        error_labels = {
            "name":"Имя", "contact_method":"Способ связи", "contact_value":"Контакт",
            "company":"Компания", "project_types":"Тип разработки", "message":"Задача",
            "references":"Сайт и референсы", "budget":"Бюджет", "deadline":"Сроки", "consent":"Согласие",
        }
        errors = "".join(f'<li>{error_labels[key]} — {escape(value)}</li>'
                         for key,value in data.get("errors", {}).items())
        reference = f'<p>Номер заявки {escape(data["id"])}</p>' if "id" in data else ""
        content = (
            '<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width">'
            '<meta name="robots" content="noindex"><title>Заявка · LXST Dev</title>'
            '<link rel="icon" href="/favicon.svg" type="image/svg+xml">'
            '<link rel="stylesheet" href="/contact-response.css">'
            f'<main><h1>{message}</h1>{reference}'
            + (f"<ul>{errors}</ul>" if errors else "")
            + (retry_form(values, version) if values is not None else "")
            + '<p><a href="/#contact">Вернуться к контактам</a></p></main></html>'
        )
        media = "text/html"
    content = content.encode("utf-8")
    headers = [("Content-Type", media + "; charset=utf-8"), ("Content-Length", str(len(content))),
               ("Cache-Control", "no-store"), ("X-Content-Type-Options", "nosniff"), ("Referrer-Policy", "same-origin")]
    if retry:
        headers.append(("Retry-After", str(retry)))
    if not as_json:
        headers.append(("Content-Security-Policy", "default-src 'none'; style-src 'self'; img-src 'self'; "
                        "form-action 'self'; base-uri 'none'; frame-ancestors 'none'"))
    start(f"{status} {STATUS[status]}", headers)
    return [content]


def create_app(store, settings, *, clock=time.time):
    def app(env, start_response):
        target, method = env.get("PATH_INFO"), env.get("REQUEST_METHOD")
        if target == "/_health" and method == "GET":
            try:
                store.counts()
                return response(start_response, 200, {"ok": True})
            except sqlite3.Error:
                return response(start_response, 503, {"ok": False})
        if target != "/api/contact":
            return response(start_response, 404, {"code":"not_found"})
        if method != "POST":
            return response(start_response, 405, {"code":"method"})
        media = env.get("CONTENT_TYPE", "").split(";",1)[0].strip().lower()
        as_json = media != "application/x-www-form-urlencoded"
        values = None
        try:
            if not origin_allowed(env, settings.origin):
                raise Refused(403, "origin")
            scope = client_scope(env, settings.salt)
            if not as_json:
                values = read_body(env, media)
            if not settings.accepting:
                raise Refused(503, "unavailable")
            now = int(clock())
            store.charge_ip(scope, now)
            data = read_body(env, media) if values is None else values
            if data.get("website_confirm", "") != "":
                raise Refused(400, "invalid")
            values = data
            clean, errors = validate(data, settings.policy)
            if errors:
                return response(start_response, 422, {"code":"invalid","errors":errors}, as_json=as_json,
                                values=values, version=settings.policy)
            payload = json.dumps(clean, ensure_ascii=False, sort_keys=True, separators=(",",":"))
            digest = signed(settings.salt, "payload:" + settings.policy + ":" + payload)
            requested = data.get("submission_id", "")
            if not isinstance(requested, str):
                raise Refused(400, "invalid")
            if requested:
                try:
                    key = UUID(requested)
                    if key.version != 4 or str(key) != requested:
                        raise ValueError
                except ValueError as exc:
                    raise Refused(400, "invalid") from exc
                dedupe = signed(settings.salt, "submission:" + requested)
            else:
                dedupe = signed(settings.salt, "html:" + scope + ":" + digest)
            request_id, created = store.submit(uuid4().hex, now, payload, digest, dedupe, settings.policy, bool(requested))
            return response(start_response, 201 if created else 200, {"id":request_id,"message":SUCCESS}, as_json=as_json)
        except Refused as exc:
            return response(start_response, exc.status, {"code":exc.code}, as_json=as_json, retry=exc.retry,
                            values=values if exc.status in {409, 429, 503} else None, version=settings.policy)
        except sqlite3.Error:
            return response(start_response, 503, {"code":"unavailable"}, as_json=as_json,
                            values=values, version=settings.policy)
    return app


def from_env():
    accepting = os.environ.get("CONTACT_ACCEPTING") == "1"
    policy = os.environ.get("CONTACT_POLICY_VERSION", OPTIONS["policyVersion"])
    salt = os.environ["CONTACT_HMAC_SECRET"]
    if len(salt) < 32 or (accepting and
                          (not OPTIONS["documentsApproved"] or policy != OPTIONS["policyVersion"])):
        raise RuntimeError("Invalid contact service configuration")
    settings = Settings(os.environ["CONTACT_ORIGIN"], salt, policy, accepting)
    return create_app(configured_store(), settings)
