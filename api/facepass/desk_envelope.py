"""Keep transient kiosk data scoped to one organization, site, device and use."""

import json
import os

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from .desk_ui import Session
from .security import b64, canonical, decode


def seal(s: Session, body: dict, context: str):
    prefix = os.urandom(12)
    aes = AESGCM(s.t.cfg.derive(f"center-desk/{context}/{s.t.org}/{s.t.site}"))
    return b64(prefix + aes.encrypt(prefix, canonical(body), s.t.actor.bytes))


def unseal(s: Session, value: str, context: str):
    packet = decode(value)
    aes = AESGCM(s.t.cfg.derive(f"center-desk/{context}/{s.t.org}/{s.t.site}"))
    return json.loads(aes.decrypt(packet[:12], packet[12:], s.t.actor.bytes))
