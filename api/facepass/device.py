import hashlib
import hmac
import os
from dataclasses import dataclass
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from psycopg import Connection
from psycopg.errors import UniqueViolation

from . import branding, kiosk_accounts
from .approvals import artifact
from .db import Scope, bind
from .db import connection as pooled
from .face_roster import eligible
from .features import contract_for
from .releases import platform_for
from .schema import (
    HELP_LIFETIME,
    Artifact,
    Attempt,
    Data,
    Enroll,
    HelpRequest,
    History,
    KioskLogin,
    Pair,
    Profile,
    SignedReply,
    Sync,
)
from .security import (
    b64,
    canonical,
    decode,
    epoch,
    log_seal,
    public_key,
    template_aad,
    validate_vector,
    verify,
)
from .visits import record_visit

router = APIRouter(
    prefix="/v1/device", tags=["단말 서명 요청"], responses={401: {"description": "단말 인증 실패"}}
)
unauthorized = "단말을 확인할 수 없습니다"
RGB_TRIALS = {("ios", "0.5.8"), ("ipados", "0.5.8"), ("android", "0.6.5")}


@dataclass
class Proof:
    org: UUID
    device: UUID
    nonce: UUID
    operation: str
    signature: str
    message: bytes


async def proof(
    request: Request,
    x_org: UUID = Header(),
    x_device: UUID = Header(),
    x_time: int = Header(),
    x_nonce: UUID = Header(),
    x_signature: str = Header(max_length=160),
) -> Proof:
    if request.url.query or abs(epoch() - x_time) > 60:
        raise HTTPException(401, unauthorized)
    path = request.url.path
    digest = hashlib.sha256(await request.body()).hexdigest()
    message = "\n".join(
        ["FP1", "POST", path, str(x_org), str(x_device), str(x_time), str(x_nonce), digest]
    ).encode()
    return Proof(x_org, x_device, x_nonce, path.rsplit("/", 1)[1], x_signature, message)


@dataclass
class Terminal(Scope):
    request: Proof
    row: dict
    workplace_row: dict

    def reply(self, action: str, **data):
        if self.request.operation in {"sync", "local-sync"} and action not in {"wipe", "blocked"}:
            version = self.conn.execute(
                "SELECT revision FROM organization_branding WHERE org_id=%s", (self.org,)
            ).fetchone()
            if version:
                data["brand_revision"] = version["revision"]
            if self.request.operation == "sync" or action == "connected":
                data["services"] = self.services()
                if self.row["purpose"] == "attendance":
                    data["assistance"] = self.help_status()
        return self.cfg.sign(
            {
                "org_id": str(self.org),
                "device_id": str(self.actor),
                "nonce": str(self.request.nonce),
                "operation": self.request.operation,
                "issued_at": epoch(),
                "action": action,
                "purpose": self.row["purpose"],
                **data,
            }
        )

    def current_update_receipt(self) -> dict | None:
        # A signed hint can suppress a redundant /ota request, never authorize an install.
        # A stop hides the latest release and must not reactivate an earlier one.
        return self.conn.execute(
            """SELECT r.build,r.display_revision AS display
               FROM kiosk_receipts r
               WHERE r.org_id=%(org)s AND r.site_id=%(site)s AND r.device_id=%(device)s
                 AND r.version=%(version)s AND r.status IN ('idle','installed','newer')
                 AND r.last_seen > now()-interval '5 minutes'
                 AND r.app_revision=coalesce((
                   SELECT CASE WHEN stopped_at IS NULL THEN revision END FROM kiosk_updates
                   WHERE org_id=%(org)s AND platform=%(platform)s AND kind='app'
                   ORDER BY revision DESC LIMIT 1
                 ),0)
                 AND r.display_revision>=coalesce((
                   SELECT CASE WHEN stopped_at IS NULL THEN revision END FROM kiosk_updates
                   WHERE org_id=%(org)s AND platform=%(platform)s AND kind='display'
                   ORDER BY revision DESC LIMIT 1
                 ),0)""",
            {
                "org": self.org,
                "site": self.site,
                "device": self.actor,
                "version": self.row["app_version"],
                "platform": platform_for(self.row["platform"]),
            },
        ).fetchone()

    def help_status(self) -> str:
        if not self.row["help_at"] or self.row["help_at"] + HELP_LIFETIME <= epoch():
            return "idle"
        return "accepted" if self.row["help_accepted"] else "requested"

    def trial_permit(self) -> dict | None:
        d, w = self.row, self.workplace_row
        camera = d["face_camera"]
        if camera == "rgb_challenge_v1":
            supported = not d["moveface"] and (d["platform"], d["app_version"]) in RGB_TRIALS
        else:
            # The legacy implicit depth mode is exclusive to Apple devices.
            supported = camera in (None, "depth") and (
                d["platform"] == "ios"
                or (
                    d["platform"] == "ipados"
                    and not d["moveface"]
                    and (camera == "depth" or d["ipad_depth"] is True)
                )
            )
        if (
            not supported
            or d["purpose"] != "attendance"
            or d["local_sync"]
            or d["state"] != "paired"
            or not d["public_key"]
            or not w["enabled"]
            or w["deleted_at"]
            or w["model_version"] is not None
            or not self.contract.has("kiosk", "people", "member", "kiosk_login", "face")
        ):
            return None
        return self.conn.execute(
            """SELECT coalesce(scope_id,id) AS id,id AS registration_id,expires,camera
            FROM ios_face_trials t WHERE org_id=%s AND site_id=%s AND stopped_at IS NULL
            AND device_id=%s AND version=%s AND key_hash=%s AND camera=%s AND camera_revision=%s
            AND starts<=%s AND expires>%s AND (camera='depth' OR EXISTS (
                SELECT 1 FROM kiosk_accounts a
                WHERE (a.org_id,a.site_id,a.device_id)=(t.org_id,t.site_id,t.device_id)
                AND a.password_hash IS NOT NULL
            ))""",
            (
                self.org,
                self.site,
                self.actor,
                d["app_version"],
                hashlib.sha256(d["public_key"]).digest(),
                camera or "depth",
                d["camera_revision"],
                epoch(),
                epoch(),
            ),
        ).fetchone()

    def face_status(self) -> str | None:
        # The menu can describe a contracted method, but this never grants a
        # camera lease, downloads a model or authorizes attendance.
        d, w = self.row, self.workplace_row
        if d["purpose"] != "attendance" or not self.contract.has("face"):
            return None
        if d["platform"] == "windows" or d["local_sync"]:
            return "unsupported"
        if not w["profile"] or w["disabled"] or w["approved_until"] <= epoch():
            return "model"
        if not self.model_authorized():
            return "device"
        return "ready" if d["health"] in ("ok", "camera", "standby") else "unavailable"

    def services(self):
        attendance = self.row["purpose"] == "attendance"
        trial = self.trial_permit()
        face_status = "trial" if trial else self.face_status()
        info = self.conn.execute(
            """SELECT o.name,p.kiosk_enabled FROM organizations o LEFT JOIN application_portals p
               ON p.org_id=o.id AND p.site_id=%s WHERE o.id=%s""",
            (self.site, self.org),
        ).fetchone()
        onsite = (
            self.contract.has("onsite")
            and info["kiosk_enabled"]
            and not self.row["intake_paused"]
            and self.row["purpose"] != "access"
        )
        return {
            "organization": info["name"],
            "site": self.workplace_row["name"],
            # Keep the old boolean strictly tied to authorization for earlier apps.
            "face": face_status == "ready",
            **(
                {
                    "face_trial": {
                        "id": str(trial["id"]),
                        "expires": trial["expires"],
                        **({"camera": trial["camera"]} if self.row["face_camera"] else {}),
                        "sharing": "organization"
                        if self.contract.operations.face_sharing
                        else "site",
                    }
                }
                if trial
                else {}
            ),
            **({"face_status": face_status} if face_status else {}),
            "qr": attendance and self.contract.has("qr"),
            "login": attendance and self.contract.has("kiosk_login"),
            "clubs": bool(
                onsite
                and attendance
                and self.contract.has("clubs", "member")
                and (self.contract.has("qr") or self.contract.has("kiosk_login"))
            ),
            "kinds": self.contract.kinds if onsite else [],
            **(
                {
                    "facility_visit": self.contract.has("facility_visit"),
                    "center_lookup": self.contract.operations.birth_lookup
                    or self.contract.operations.number_lookup,
                    "center_signup": self.contract.has("kiosk_join")
                    and self.workplace_row["signup_open"],
                    "titles": {
                        key: getattr(self.contract.operations, key + "_title")
                        for key in ("room", "program", "equipment", "signup")
                    },
                }
                if onsite and self.contract.portal()
                else {}
            ),
            "frontdesk": bool(onsite and self.contract.has("frontdesk")),
        }

    def authenticate(self, point: bytes):
        try:
            key = public_key(point)
        except ValueError as e:
            raise HTTPException(401, unauthorized) from e
        verify(key, self.request.signature, self.request.message)
        result = self.conn.execute(
            """INSERT INTO request_nonces(org_id,site_id,device_id,nonce)
            VALUES (%s,%s,%s,%s) ON CONFLICT DO NOTHING RETURNING nonce""",
            (self.org, self.site, self.actor, self.request.nonce),
        ).fetchone()
        if not result:
            raise HTTPException(409, "이미 처리한 요청입니다")

    def ready(self):
        return self.row["health"] == "ok" and self.model_authorized()

    def model_authorized(self):
        d, w = self.row, self.workplace_row
        return bool(
            self.contract.has("face")
            and self.cfg.verifier
            and d["platform"] != "windows"
            and not d["local_sync"]
            and d["state"] == "paired"
            and w["enabled"]
            and not w["deleted_at"]
            and w["profile"]
            and not w["disabled"]
            and w["approved_until"] > epoch()
            and (d["trusted_until"] or 0) > epoch()
            and d["approved_app"] == d["app_version"]
            and d["approved_model"] == w["model_version"]
        )

    def profile(self) -> Profile:
        if not self.ready():
            raise HTTPException(403, "단말 또는 모델 승인이 필요합니다")
        return Profile.model_validate(self.workplace_row["profile"])

    def participants(self):
        return eligible(self, self.workplace_row["model_version"], self.row["purpose"])


def terminal(
    request: Request,
    p: Proof = Depends(proof),
    conn: Connection = Depends(pooled, scope="function"),
) -> Terminal:
    bind(conn, p.org)
    device = conn.execute(
        "SELECT site_id FROM devices WHERE org_id=%s AND id=%s", (p.org, p.device)
    ).fetchone()
    if not device:
        raise HTTPException(401, unauthorized)
    site = device["site_id"]
    bind(conn, p.org, site)
    policy = contract_for(conn, p.org)
    # Always acquire the site lock before the device. Never use a roster mid-update.
    lock = (
        " FOR UPDATE OF w"
        if p.operation in {"enroll", "register", "local-sync"}
        else " FOR SHARE OF w"
    )
    w = conn.execute(
        """SELECT w.*,m.profile,m.disabled,m.approved_until,coalesce(e.generation,0) AS face_epoch FROM workplaces w
        LEFT JOIN face_epochs e ON e.org_id=w.org_id
        LEFT JOIN model_versions m ON (m.org_id,m.version)=(w.org_id,w.model_version)
        WHERE w.org_id=%s AND w.id=%s"""
        + lock,
        (p.org, site),
    ).fetchone()
    row = conn.execute(
        """SELECT d.*,c.pairing_hash,c.pairing_until>clock_timestamp() AS can_pair,c.public_key,
         c.wipe_public_key,
         c.trusted_until,c.approved_app,c.approved_model,c.moveface FROM devices d
         JOIN device_credentials c ON (c.org_id,c.device_id)=(d.org_id,d.id)
         WHERE d.org_id=%s AND d.id=%s FOR UPDATE OF d,c""",
        (p.org, p.device),
    ).fetchone()
    if not row or not w or row["state"] == "wiped":
        raise HTTPException(401, unauthorized)
    w["revision"] += w["face_epoch"]
    t = Terminal(
        conn, request.app.state.settings, p.org, p.device, site, p, row, w, contract=policy
    )
    if p.operation not in {"sync", "wipe", "local-sync", "moveface-ready"}:
        kiosk_accounts.require_purpose(policy, row["purpose"])
        if p.operation in {"enroll", "model", "history", "decide"}:
            policy.require("face")
    if not policy.has("offline"):
        w["offline_seconds"] = 0
    if p.operation != "pair":
        point = row["public_key"]
        if row["wipe_public_key"] is not None:
            # An old installation can fetch and acknowledge its own wipe only.
            if row["state"] != "wipe" or p.operation not in {"sync", "wipe"}:
                raise HTTPException(401, unauthorized)
            point = row["wipe_public_key"]
        if not point:
            raise HTTPException(401, unauthorized)
        t.authenticate(point)
        # MoveFace keys can neither request an attendance ticket nor invoke any
        # ordinary terminal method (including member-login's attendance default).
        if row["moveface"]:
            if p.operation not in {
                "wipe",
                "moveface-ready",
                "operator",
                "moveface-member",
                "moveface-read",
                "moveface-end",
                "trial-enroll",
            }:
                raise HTTPException(403, "무브페이스에서 사용할 수 없는 기능입니다.")
        elif p.operation.startswith("moveface-"):
            raise HTTPException(403, "무브페이스 전용 요청입니다.")
        if row["local_sync"] and p.operation not in {
            "local-sync",
            "ota",
            "wipe",
            "apply",
            "branding",
            "member-qr",
            "member-login",
            "member-end",
            "help",
            "desk",
        }:
            raise HTTPException(403, "출석 전용 단말에서 사용할 수 없는 기능입니다")
        if row["state"] != "paired" and p.operation not in {
            "sync",
            "wipe",
            "local-sync",
            "moveface-ready",
        }:
            raise HTTPException(403, "비활성 단말입니다")
    return t


@router.post("/help", response_model=SignedReply)
def call_staff(data: HelpRequest, t: Terminal = Depends(terminal)):
    if (
        t.row["purpose"] != "attendance"
        or not t.workplace_row["enabled"]
        or t.workplace_row["deleted_at"]
    ):
        raise HTTPException(403, "사용할 수 없는 단말입니다")
    # terminal() holds the device row lock. Repeated taps cannot pile up or
    # extend an unattended call indefinitely, even with concurrent requests.
    status = t.help_status()
    if status == "idle":
        t.conn.execute(
            """UPDATE devices SET help_id=gen_random_uuid(),help_at=%s,help_language=%s,
               help_accepted=false WHERE org_id=%s AND site_id=%s AND id=%s""",
            (epoch(), data.language, t.org, t.site, t.actor),
        )
        t.audit("device.help", t.actor, t.site)
        status = "requested"
    return t.reply("assistance", status=status)


@router.post("/branding", response_model=SignedReply)
def kiosk_brand(data: branding.BrandVersion, t: Terminal = Depends(terminal)):
    if not t.workplace_row["enabled"] or t.workplace_row["deleted_at"]:
        raise HTTPException(403, "비활성 사업장입니다")
    current = branding.current(t.conn, t.org)
    if current["revision"] == data.revision:
        return t.reply("unchanged")
    return t.reply("branding", **current)


@router.post("/kiosk-login")
def login_kiosk(data: KioskLogin, request: Request):
    return kiosk_accounts.login(data, request)


def separate_pending_wipe(t: Terminal, point: bytes) -> None:
    """Preserve the old wipe channel after the same iOS device signs a new invite."""
    if (
        t.row["platform"] not in {"ios", "ipados"}
        or t.row["purpose"] != "attendance"
        or t.row["local_sync"]
        or t.row["moveface"]
    ):
        return

    # Never transfer an active binding, change a site's scope or inherit any
    # approval. A legacy pairing code is not a kiosk account login.
    previous = t.conn.execute(
        """SELECT d.id FROM devices d
        JOIN device_credentials c ON (c.org_id,c.site_id,c.device_id)=(d.org_id,d.site_id,d.id)
        JOIN kiosk_accounts old ON (old.org_id,old.site_id,old.device_id)=(d.org_id,d.site_id,d.id)
        WHERE d.org_id=%s AND d.site_id=%s AND d.id<>%s
          AND c.public_key=%s AND d.state='wipe' AND d.platform=%s AND d.purpose='attendance'
          AND NOT d.local_sync AND NOT c.moveface AND old.password_hash IS NULL
          AND EXISTS (SELECT 1 FROM kiosk_accounts a
             WHERE a.org_id=d.org_id AND a.site_id=d.site_id
             AND a.device_id=%s AND a.password_hash IS NOT NULL)
        FOR UPDATE OF d,c""",
        (t.org, t.site, t.actor, point, t.row["platform"], t.actor),
    ).fetchone()
    if previous:
        t.conn.execute(
            """UPDATE device_credentials SET wipe_public_key=public_key,public_key=NULL,
               approval_hash=NULL,trusted_until=NULL,approved_app=NULL,approved_model=NULL
               WHERE org_id=%s AND site_id=%s AND device_id=%s""",
            (t.org, t.site, previous["id"]),
        )
        t.audit("device.wipe_key_separated", previous["id"])


@router.post("/pair", response_model=SignedReply)
def pair(data: Pair, t: Terminal = Depends(terminal)):
    if (
        t.row["state"] != "new"
        or not t.workplace_row["enabled"]
        or t.workplace_row["deleted_at"]
        or not t.row["can_pair"]
        or (data.client == "moveface") != t.row["moveface"]
        or data.platform != t.row["platform"]
        or not hmac.compare_digest(
            t.cfg.mac("pair", data.code.encode()), t.row["pairing_hash"] or b""
        )
    ):
        raise HTTPException(401, unauthorized)
    try:
        point = decode(data.public_key)
    except ValueError as e:
        raise HTTPException(401, unauthorized) from e
    t.authenticate(point)
    separate_pending_wipe(t, point)
    try:
        t.conn.execute(
            """UPDATE device_credentials SET public_key=%s,pairing_hash=NULL,pairing_until=NULL
            WHERE org_id=%s AND device_id=%s""",
            (point, t.org, t.actor),
        )
    except UniqueViolation as error:
        if error.diag.constraint_name != "device_credentials_org_id_public_key_key":
            raise
        raise HTTPException(409, "이 기기는 이미 다른 키오스크 계정에 연결되어 있습니다.") from None
    t.conn.execute(
        "UPDATE devices SET state='paired',last_seen=now() WHERE org_id=%s AND id=%s",
        (t.org, t.actor),
    )
    t.audit("device.paired", t.actor)
    if t.row["moveface"]:
        return t.reply("paired", client="moveface")
    return t.reply("paired", local_sync=t.row["local_sync"])


@router.post("/wipe", response_model=SignedReply)
def wipe(_: Data, t: Terminal = Depends(terminal)):
    if t.row["state"] != "wipe":
        raise HTTPException(409, "폐기 요청이 없습니다")
    t.conn.execute(
        "UPDATE devices SET state='wiped',last_seen=now() WHERE org_id=%s AND id=%s",
        (t.org, t.actor),
    )
    t.conn.execute(
        """UPDATE device_credentials SET public_key=NULL,wipe_public_key=NULL,approval_hash=NULL,trusted_until=NULL
          WHERE org_id=%s AND device_id=%s""",
        (t.org, t.actor),
    )
    if t.row["local_sync"]:
        # The acknowledgement follows local erasure. Release only this
        # terminal's active bindings, keeping unrelated memberships and visits.
        t.conn.execute(
            """UPDATE local_members SET retired=true
            WHERE org_id=%s AND site_id=%s AND device_id=%s AND NOT retired""",
            (t.org, t.site, t.actor),
        )
    t.audit("device.wipe_confirmed", t.actor)
    return t.reply("wiped")


def roster(t: Terminal, rows: list[dict]):
    boxes = {}
    people = []
    for r in rows:
        source = r["site_id"]
        if source not in boxes:
            boxes[source] = t.cfg.box(t.org, source)
        box = boxes[source]
        aad = template_aad(t.org, source, r["user_id"], t.workplace_row["model_version"])
        raw = box.decrypt(r["nonce"], r["ciphertext"], aad)
        people.append(
            {
                "id": str(r["user_id"]),
                "start": r["starts"],
                "end": r["ends"],
                "vectors": [b64(raw[i : i + 512]) for i in range(0, len(raw), 512)],
            }
        )
    return people


@router.post("/sync", response_model=SignedReply)
def sync(data: Sync, t: Terminal = Depends(terminal)):
    # Only an attendance kiosk may report its front-camera method. Once a
    # device reports it, missing reports must not restore legacy phone defaults.
    d = t.row
    if d["wipe_public_key"] is not None:
        return t.reply("wipe")
    camera = depth = None
    camera_revision = d["camera_revision"]
    if (
        d["platform"] in ("ios", "ipados", "android")
        and d["purpose"] == "attendance"
        and not d["moveface"]
    ):
        camera = data.face_camera
        if d["platform"] == "android" and camera == "depth":
            camera = "unavailable"
        if camera is None and (
            d["face_camera"] is not None or "face_camera" in data.model_fields_set
        ):
            camera = "unavailable"
        if camera is None and d["platform"] == "ipados":
            depth = data.ipad_depth
        if camera and (
            camera != (d["face_camera"] or "depth")
            or (d["app_version"] and d["app_version"] != data.app_version)
        ):
            # The device lock covers this update and the resulting signed reply.
            # Returning to a previous method/version cannot restore a stale permit.
            camera_revision += 1
    t.conn.execute(
        """UPDATE devices SET last_seen=now(),app_version=%s,model_version=%s,
        health=%s,memory_mb=%s,ipad_depth=%s,face_camera=%s,camera_revision=%s
        WHERE org_id=%s AND id=%s""",
        (
            data.app_version,
            data.model_version,
            data.health,
            data.memory_mb,
            depth,
            camera,
            camera_revision,
            t.org,
            t.actor,
        ),
    )
    t.conn.execute(
        """DELETE FROM request_nonces WHERE org_id=%s AND device_id=%s
        AND received_at<now()-interval '5 minutes'""",
        (t.org, t.actor),
    )
    if t.row["app_version"] and t.row["app_version"] != data.app_version:
        t.conn.execute(
            """UPDATE device_credentials SET trusted_until=NULL,
              integrity_floor=GREATEST(integrity_floor,%s) WHERE org_id=%s AND device_id=%s""",
            (epoch(), t.org, t.actor),
        )
        t.row["trusted_until"] = None
        t.audit("device.app_changed", t.actor)
    t.row.update(
        app_version=data.app_version,
        health=data.health,
        ipad_depth=depth,
        face_camera=camera,
        camera_revision=camera_revision,
    )
    w = t.workplace_row
    now = epoch()
    revision = w["revision"]
    extra = {"features": t.contract.public()["features"]}
    until = offline = now
    if t.row["state"] == "wipe":
        action = "wipe"
    elif (
        not t.contract.has("kiosk")
        or (t.row["purpose"] == "reservation" and not t.contract.has("reservation"))
        or (t.row["purpose"] == "access" and not t.contract.has("face"))
        or t.row["state"] == "blocked"
        or not w["enabled"]
        or w["deleted_at"]
    ):
        action = "blocked"
    elif not t.ready():
        action = "pending"
    else:
        p = t.profile()
        action = "unchanged" if data.revision == revision else "ready"
        if action == "ready":
            rows = t.participants()
            if len(rows) > p.max_people:
                raise HTTPException(409, "검증된 명단 규모를 초과했습니다")
            extra.update(site_id=str(t.site), model=p.model_dump(), people=roster(t, rows))
            t.audit("templates.synced", t.actor)
        cap = min(w["approved_until"], t.row["trusted_until"])
        offline = now if t.row["purpose"] == "reservation" else min(now + w["offline_seconds"], cap)
        until = min(max(now + 135, offline), cap)
        extra.update(revision=revision, lease_until=until, offline_until=offline)
    t.conn.execute(
        """INSERT INTO device_sync_logs(org_id,site_id,device_id,id,issued_at,lease_until,
        offline_until,revision,version,action) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
        (
            t.org,
            t.site,
            t.actor,
            t.request.nonce,
            now,
            until,
            offline,
            revision,
            w["model_version"],
            action,
        ),
    )
    if action in {"pending", "ready", "unchanged"}:
        if receipt := t.current_update_receipt():
            extra["ota_current"] = receipt
    return t.reply(action, **extra)


@router.post("/model", response_model=SignedReply)
def weights(data: Artifact, t: Terminal = Depends(terminal)):
    p = t.profile()
    if p.version != data.version:
        raise HTTPException(403, "사업장 모델 버전이 다릅니다")
    digest = p.pad_hash if data.kind == "pad" else p.embedding_hash
    t.audit("model.downloaded", t.actor)
    return t.reply("model", data=b64(artifact(t.cfg, digest)))


@router.post("/enroll", response_model=SignedReply)
def enroll(data: Enroll, t: Terminal = Depends(terminal)):
    p = t.profile()
    if data.version != p.version or data.revision != t.workplace_row["revision"]:
        raise HTTPException(409, "명단을 다시 동기화해 주세요")
    ticket = t.conn.execute(
        """DELETE FROM enrollment_tickets WHERE org_id=%s AND site_id=%s
        AND device_id=%s AND ticket_hash=%s AND expires_at>now() RETURNING user_id,share_org""",
        (t.org, t.site, t.actor, t.cfg.mac("ticket", data.ticket.encode())),
    ).fetchone()
    if not ticket:
        raise HTTPException(403, "유효한 등록 코드가 필요합니다")
    if ticket["share_org"] != t.contract.operations.face_sharing:
        raise HTTPException(409, "공유 설정이 변경되어 새 등록 코드가 필요합니다.")
    user = ticket["user_id"]
    permission = t.conn.execute(
        """SELECT 1 FROM access_permissions a JOIN users u ON (u.org_id,u.id)=(a.org_id,a.user_id)
        WHERE a.org_id=%s AND a.site_id=%s AND a.user_id=%s AND a.enabled AND a.basis='consent' AND a.ends>%s
        AND u.enabled""",
        (t.org, t.site, user, epoch()),
    ).fetchone()
    front, left, right = data.shots
    if (
        not permission
        or abs(front.yaw) > p.front_yaw
        or left.yaw > -p.side_yaw
        or right.yaw < p.side_yaw
        or any(
            s.live < p.pad_min or not p.min_span_ms <= s.span_ms <= (p.frames - 1) * p.max_gap_ms
            for s in data.shots
        )
    ):
        raise HTTPException(403, "등록 요건을 충족하지 못했습니다")
    try:
        vectors = [validate_vector(s.vector) for s in data.shots]
    except ValueError as e:
        raise HTTPException(422, "인식 데이터 형식 오류") from e
    if len(set(vectors)) != 3:
        raise HTTPException(422, "서로 다른 방향에서 다시 등록해 주세요")
    nonce = os.urandom(12)
    encrypted = t.cfg.box(t.org, t.site).encrypt(
        nonce, b"".join(vectors), template_aad(t.org, t.site, user, p.version)
    )
    t.conn.execute(
        """INSERT INTO face_templates(org_id,site_id,user_id,version,key_id,nonce,ciphertext,share_org)
        VALUES (%s,%s,%s,%s,'v1',%s,%s,%s) ON CONFLICT(org_id,site_id,user_id) DO UPDATE SET
        version=excluded.version,key_id=excluded.key_id,nonce=excluded.nonce,ciphertext=excluded.ciphertext,share_org=excluded.share_org,enrolled_at=now()""",
        (t.org, t.site, user, p.version, nonce, encrypted, ticket["share_org"]),
    )
    t.conn.execute(
        "UPDATE access_permissions SET face_blocked=false WHERE org_id=%s AND site_id=%s AND user_id=%s",
        (t.org, t.site, user),
    )
    t.bump(t.site)
    t.audit("face.enrolled", user)
    return t.reply("enrolled")


def decide_result(t: Terminal, event: Attempt, history: bool) -> tuple[str, str, UUID | None]:
    now = epoch()
    if event.at > now + 30 or (
        not history and (event.mode != "online" or abs(event.at - now) > 10)
    ):
        return "denied", "stale", None
    if history and event.mode == "online":
        # An interrupted online request is never an asynchronous authorization.
        return "unconfirmed", "unconfirmed", None
    if event.reason != "candidate":
        return "denied", event.reason, None
    if not t.ready():
        return "denied", "untrusted", None
    p = t.profile()
    w = t.workplace_row
    lease = t.conn.execute(
        """SELECT * FROM device_sync_logs WHERE org_id=%s AND site_id=%s AND device_id=%s AND id=%s
        AND action IN ('ready','unchanged')""",
        (t.org, t.site, t.actor, event.lease_id),
    ).fetchone()
    if (
        not lease
        or event.revision != w["revision"]
        or lease["revision"] != event.revision
        or lease["version"] != p.version
        or event.version != p.version
        or event.at < lease["issued_at"]
        or event.at >= lease["lease_until"]
        or (not history and now >= lease["lease_until"])
    ):
        return "denied", "stale", None
    if history and (not w["offline_seconds"] or event.at >= lease["offline_until"]):
        return "denied", "expired", None
    if (
        event.live < p.pad_min
        or not p.min_span_ms <= event.span_ms <= (p.frames - 1) * p.max_gap_ms
        or event.score < p.similarity
        or (event.next is not None and event.score - event.next < p.margin)
    ):
        return "denied", "evidence", None
    valid_at = event.at if history else now
    rows = eligible(
        t, p.version, t.row["purpose"], candidate=event.user_id, since=lease["issued_at"]
    )
    if (
        not rows
        or rows[0]["user_id"] != event.user_id
        or rows[0]["starts"] > min(valid_at, event.at)
        or rows[0]["ends"] <= max(valid_at, event.at)
    ):
        return "denied", "forbidden", None
    if event.next is None and len(rows) > 1:
        return "denied", "evidence", None
    return (
        ("reported", "offline", event.user_id)
        if history
        else ("approved", "matched", event.user_id)
    )


def accept(t: Terminal, event: Attempt, *, history: bool):
    digest = hashlib.sha256(canonical(event.model_dump(mode="json"))).digest()
    existing = t.conn.execute(
        "SELECT event_hash FROM access_logs WHERE org_id=%s AND device_id=%s AND id=%s",
        (t.org, t.actor, event.id),
    ).fetchone()
    if existing:
        if existing["event_hash"] != digest:
            raise HTTPException(409, "이미 사용된 이벤트 식별자입니다")
        return "denied", "duplicate"
    result, reason, user = decide_result(t, event, history)
    purpose = t.row["purpose"]
    if user and purpose != "access" and result in {"approved", "reported"}:
        outcome = record_visit(
            t,
            t.site,
            user,
            purpose,
            event.at if history else epoch(),
            event=event.id,
            offline=history,
        )
        reason = outcome
        if outcome not in {"attended", "redeemed"}:
            result = "denied"
            user = None
    if history and event.mode == "offline" and event.reason == "candidate" and result == "denied":
        # A policy conflict during reconciliation cannot undo an offline opening.
        result = "unconfirmed"
    record = dict(
        org_id=t.org,
        site_id=t.site,
        device_id=t.actor,
        id=event.id,
        user_id=user,
        occurred_at=min(event.at, epoch()),
        mode=event.mode,
        result=result,
        reason=reason,
        version=event.version,
        revision=event.revision,
        lease_id=event.lease_id,
        event_hash=digest,
    )
    record["seal"] = log_seal(t.cfg, record)
    t.conn.execute(
        """INSERT INTO access_logs(org_id,site_id,device_id,id,user_id,occurred_at,mode,result,
        reason,version,revision,lease_id,event_hash,seal) VALUES (%(org_id)s,%(site_id)s,%(device_id)s,
        %(id)s,%(user_id)s,%(occurred_at)s,%(mode)s,%(result)s,%(reason)s,%(version)s,%(revision)s,
        %(lease_id)s,%(event_hash)s,%(seal)s)""",
        record,
    )
    return result, reason


@router.post("/decide", response_model=SignedReply)
def decide(data: Attempt, t: Terminal = Depends(terminal)):
    result, reason = accept(t, data, history=False)
    info = {}
    if result == "approved" and reason == "attended":
        # Only this signed response carries the display name, never the cached gallery.
        person = t.conn.execute(
            "SELECT name,affiliation FROM users WHERE org_id=%s AND id=%s",
            (t.org, data.user_id),
        ).fetchone()
        if person:
            info["welcome"] = {"name": person["name"], "affiliation": person["affiliation"]}
    return t.reply(
        "allow" if result == "approved" else "deny", id=str(data.id), reason=reason, **info
    )


@router.post("/history", response_model=SignedReply)
def history(data: History, t: Terminal = Depends(terminal)):
    for event in data.events:
        accept(t, event, history=True)
    return t.reply("recorded", ids=[str(e.id) for e in data.events])
