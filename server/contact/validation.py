import json
from pathlib import Path
import re
from urllib.parse import urlsplit

OPTIONS = json.loads((Path(__file__).resolve().parents[2] / "src/data/contact-options.json").read_text(encoding="utf-8"))
EMAIL = re.compile(r"[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@"
                   r"(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}", re.ASCII)
HANDLE = re.compile(r"[a-zA-Z][a-zA-Z0-9_]{4,31}", re.ASCII)
LIMITS = {"name": 100, "company": 160, "message": 4000, "references": 1500, "contact_value": 254}
ACCEPTED_KEYS = set(LIMITS) | {"contact_method", "project_types", "budget", "deadline",
                               "consent", "consent_version", "website_confirm", "submission_id"}


def email_valid(value):
    return len(value) <= 254 and len(value.partition("@")[0]) <= 64 and EMAIL.fullmatch(value) is not None


def telegram(value):
    if value.startswith("@"):
        value = value[1:]
    elif "/" in value:
        try:
            url = urlsplit(value if "://" in value else "https://" + value)
            if (url.scheme not in ("http", "https") or url.netloc.lower() != "t.me"
                    or url.query or url.fragment):
                return None
            value = url.path.removeprefix("/").removesuffix("/")
        except ValueError:
            return None
    if not HANDLE.fullmatch(value) or value.lower() in {"joinchat", "addstickers", "proxy", "share", "login",
                                                       "boost", "invoice", "addemoji", "contact", "confirmphone",
                                                       "addlist", "addtheme", "iv", "premium"}:
        return None
    return "@" + value.lower()


def validate(raw, policy):
    clean, errors = {}, {}
    for key, limit in LIMITS.items():
        value = raw.get(key, "")
        if not isinstance(value, str) or any(
            ord(ch) < 32 and (key not in {"message", "references"} or ch not in "\r\n\t") or ord(ch) == 127
            or 0xD800 <= ord(ch) <= 0xDFFF for ch in value
        ):
            errors[key] = "Проверьте символы в поле."
            continue
        if len(value.encode("utf-16-le")) // 2 > limit:
            errors[key] = f"Максимум {limit} символов."
            continue
        clean[key] = value.strip()
        if key in {"name", "message", "contact_value"} and not clean[key]:
            errors[key] = "Заполните это поле."
    method = raw.get("contact_method")
    value = clean.get("contact_value", "")
    if method not in ("email", "telegram"):
        errors["contact_method"] = "Выберите способ связи."
    else:
        clean["contact_method"] = method
        if value and method == "email" and not email_valid(value):
            errors["contact_value"] = "Введите действительный email."
        if value and method == "telegram":
            normalized = telegram(value)
            if normalized:
                clean["contact_value"] = normalized
            else:
                errors["contact_value"] = "Введите публичный @username или ссылку t.me."
    types = raw.get("project_types", [])
    choices = OPTIONS["projectTypes"]
    if (not isinstance(types, list) or not 1 <= len(types) <= len(choices)
            or any(not isinstance(choice, str) or choice not in choices for choice in types)):
        errors["project_types"] = "Выберите хотя бы один допустимый вариант."
    else:
        clean["project_types"] = [choice for choice in choices if choice in types]
    for key, choices in (("budget", OPTIONS["budgets"]), ("deadline", OPTIONS["deadlines"])):
        value = raw.get(key, "")
        if not isinstance(value, str) or (value and value not in choices):
            errors[key] = "Выберите значение из списка."
        else:
            clean[key] = value
    if raw.get("consent") is not True and raw.get("consent") != "yes":
        errors["consent"] = "Подтвердите согласие."
    if raw.get("consent_version") != policy:
        errors["consent"] = "Откройте свежую версию формы и проверьте условия согласия."
    return clean, errors
