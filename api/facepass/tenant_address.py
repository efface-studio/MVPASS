"""Address rules shared by HTTP tenant lookup and kiosk credentials."""

import re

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
