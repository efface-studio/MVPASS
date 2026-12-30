"""Issue a one-use invitation for one installation. Member login is unrelated."""

import secrets
from threading import BoundedSemaphore
from unicodedata import normalize
from uuid import UUID

from argon2.exceptions import VerificationError
from fastapi import HTTPException, Request

from .auth import Admin, dummy, passwords, throttle_login
from .db import Scope, bind
from .features import Contract, contract_for
from .schema import KioskAccount, KioskLogin, valid_password
from .security import b64, public_bytes
from .tenant_address import display_kiosk

# Keep memory-hard verification on the unauthenticated endpoint bounded.
_verifications = BoundedSemaphore(3)


def require_purpose(contract: Contract, purpose: str):
    contract.require("kiosk")
    if purpose == "reservation":
        contract.require("reservation")
    if purpose == "access":
        contract.require("face")


def pairing(ctx: Scope, site: UUID, device: UUID, *, by_login: bool = False):
    code = secrets.token_urlsafe(32)
    ctx.conn.execute(
        """INSERT INTO device_credentials(org_id,site_id,device_id,pairing_hash,pairing_until)
        VALUES (%s,%s,%s,%s,clock_timestamp()+%s*interval '1 second')
        ON CONFLICT(org_id,device_id) DO UPDATE SET
        pairing_hash=excluded.pairing_hash,pairing_until=excluded.pairing_until""",
        (ctx.org, site, device, ctx.cfg.mac("pair", code.encode()), 60 if by_login else 600),
    )
    return {
        "org_id": ctx.org,
        "device_id": device,
        "code": code,
        "url": ctx.cfg.device_origin or ctx.cfg.origin,
        **({"tls_ca": ctx.cfg.device_ca} if ctx.cfg.device_ca else {}),
        "server_key": b64(public_bytes(ctx.cfg.signer.public_key())),
    }


def require_new_password(digest: str, password: str):
    # Never let the retired installation's old credentials claim its successor.
    try:
        if passwords.verify(digest, password):
            raise HTTPException(422, "교체 전 키오스크와 다른 비밀번호를 입력해 주세요.")
    except VerificationError:
        return


def save_account(ctx: Admin, site: UUID, device: UUID, account: KioskAccount):
    full = f"{ctx.kiosk_code}.{account.login}"
    legacy = f"{ctx.slug}.{account.login}"
    if not valid_password(account.login, account.password) or normalize(
        "NFC", account.password
    ) in (full, legacy, display_kiosk(legacy)):
        raise HTTPException(422, "아이디와 다른 8자 이상의 비밀번호를 입력해 주세요.")
    if not account.password.isprintable():
        raise HTTPException(422, "키오스크에서 입력할 수 있는 비밀번호를 사용해 주세요.")
    ctx.conn.execute(
        """INSERT INTO kiosk_accounts(org_id,site_id,device_id,login,password_hash)
        VALUES (%s,%s,%s,%s,%s) ON CONFLICT (org_id,device_id) DO UPDATE SET
        password_hash=excluded.password_hash""",
        (ctx.org, site, device, account.login, passwords.hash(account.password)),
    )
    # Also invalidates any in-flight legacy invite or prior login.
    ctx.conn.execute(
        """INSERT INTO device_credentials(org_id,site_id,device_id) VALUES (%s,%s,%s)
        ON CONFLICT(org_id,device_id) DO UPDATE SET pairing_hash=NULL,pairing_until=NULL""",
        (ctx.org, site, device),
    )
    return {"device_id": device, "kiosk_login": full}


def resolve_kiosk(conn, code: str):
    return conn.execute("SELECT fp.resolve_kiosk(%s) AS id", (code,)).fetchone()["id"]


def _login(data: KioskLogin, request: Request):
    cfg = request.app.state.settings
    slug, login = data.login.split(".")
    with request.app.state.pool.connection() as conn:
        org = resolve_kiosk(conn, slug)
        if not org:
            return None
        bind(conn, org)
        policy = contract_for(conn, org)
        if not policy.has("kiosk") or resolve_kiosk(conn, slug) != org:
            return None
        account = conn.execute(
            """SELECT site_id,device_id,password_hash FROM kiosk_accounts
               WHERE org_id=%s AND login=%s AND password_hash IS NOT NULL""",
            (org, login),
        ).fetchone()
        # Unknown names share one bucket. A password reset starts a fresh window.
        digest = account["password_hash"] if account else dummy
        bucket = cfg.mac("kiosk-account-login", org.bytes + digest.encode())
        throttle_login(conn, org, bucket)
        try:
            verified = passwords.verify(digest, data.password)
        except VerificationError:
            verified = False
        if not verified or not account:
            # Commit the throttle counter before returning the generic login error.
            return None

        site, device = account["site_id"], account["device_id"]
        bind(conn, org, site)
        ctx = Scope(conn, cfg, org, device, site, contract=policy)
        # Same lock order as signed requests. Re-read the credential after
        # Argon2 so a concurrent reset, transfer or revocation cannot win twice.
        active = conn.execute(
            """SELECT enabled,model_version FROM workplaces WHERE org_id=%s AND id=%s
               AND deleted_at IS NULL FOR SHARE""",
            (org, site),
        ).fetchone()
        row = conn.execute(
            """SELECT d.platform,d.purpose,d.state,d.local_sync,c.moveface FROM devices d
               JOIN device_credentials c ON (c.org_id,c.device_id)=(d.org_id,d.id)
               WHERE d.org_id=%s AND d.id=%s FOR UPDATE OF d,c""",
            (org, device),
        ).fetchone()
        if not row or not active or not active["enabled"] or row["local_sync"]:
            return None
        current = conn.execute(
            """SELECT 1 FROM kiosk_accounts WHERE org_id=%s AND device_id=%s
               AND login=%s AND password_hash=%s""",
            (org, device, login, digest),
        ).fetchone()
        if not current:
            return None
        require_purpose(policy, row["purpose"])
        if row["state"] != "new":
            raise HTTPException(409, "이미 연결되었거나 중지된 키오스크입니다.")
        if data.platform != row["platform"]:
            raise HTTPException(412, "관리자 페이지에서 키오스크의 운영체제를 확인해 주세요.")
        if data.client == "moveface":
            policy.require("people", "member", "kiosk_login", "face")
            if data.platform != "ios" or row["purpose"] != "attendance" or active["model_version"]:
                raise HTTPException(412, "무브페이스 전용 iOS 기기와 지점 설정을 확인해 주세요.")
            # Claim the role inside the login transaction, before issuing the one-use code.
            # An interrupted pairing must never be recoverable as an attendance terminal.
            if not row["moveface"]:
                conn.execute(
                    """UPDATE device_credentials SET moveface=true WHERE org_id=%s AND device_id=%s""",
                    (org, device),
                )
                ctx.audit("device.moveface", device)
        elif row["moveface"]:
            raise HTTPException(403, "무브페이스 전용 계정입니다.")
        conn.execute("DELETE FROM login_limits WHERE org_id=%s AND bucket=%s", (org, bucket))
        ctx.audit("device.account_login", device)
        return pairing(ctx, site, device, by_login=True)


def login(data: KioskLogin, request: Request):
    cfg = request.app.state.settings
    if (
        request.url.scheme != "https"
        or (cfg.device_origin and str(request.base_url).rstrip("/") != cfg.device_origin)
        or request.url.query
        or any(header in request.headers for header in ("origin", "cookie", "authorization"))
    ):
        raise HTTPException(403, "키오스크 앱에서 연결해 주세요.")
    if not _verifications.acquire(blocking=False):
        raise HTTPException(429, "잠시 후 다시 시도해 주세요.")
    try:
        result = _login(data, request)
    finally:
        _verifications.release()
    if not result:
        raise HTTPException(401, "키오스크 아이디와 비밀번호를 확인해 주세요.")
    return result
