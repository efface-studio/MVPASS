"""Address rules shared by HTTP tenant lookup and kiosk credentials."""

import re
from unicodedata import normalize

RESERVED = frozenset(("admin", "www", "api", "devices", "mail"))
LABEL = re.compile(r"[a-z0-9가-힣](?:[a-z0-9가-힣-]{0,61}[a-z0-9가-힣])?")


def address(value: str) -> str:
    # Do not let IDNA mappings turn alternate punctuation into extra labels.
    label = value.strip().lower()
    if not LABEL.fullmatch(label):
        raise ValueError("기관 주소를 확인하세요.")
    try:
        code = label.encode("idna")
        text = code.decode("idna")
    except UnicodeError as exc:
        raise ValueError("기관 주소를 확인하세요.") from exc
    if not LABEL.fullmatch(text) or text in RESERVED or len(code) > 63:
        raise ValueError("기관 주소를 확인하세요.")
    return code.decode("ascii")


def display_slug(slug: str) -> str:
    """Keep unsupported or non-round-tripping labels literal."""
    if slug.startswith("xn--"):
        try:
            text = slug.encode("ascii").decode("idna")
            if address(text) == slug:
                return text
        except ValueError:
            pass
    return slug


def display_kiosk(value: str | None) -> str | None:
    if not value or value.count(".") != 1:
        return value
    slug, suffix = value.split(".")
    return f"{display_slug(slug)}.{suffix}"


def kiosk_term(raw: str) -> str:
    """Canonical search key in addition to the untouched name search."""
    text = normalize("NFC", raw).strip().lower()
    label, dot, suffix = text.partition(".")
    try:
        return address(label) + dot + suffix
    except ValueError:
        return text
