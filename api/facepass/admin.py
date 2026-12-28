import secrets
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query

from . import branding
from .auth import Admin, admin
from .center_members import protect_update
from .db import needed
from .forms import check_answers, site_form, store_signup
from .kiosk_accounts import pairing, require_new_password, require_purpose, save_account
from .schema import (
    HELP_LIFETIME,
    DeviceCommand,
    DeviceTarget,
    HelpUpdate,
    KioskAccount,
    KioskReplacement,
    NewDevice,
    NewKiosk,
    NewPerson,
    Permission,
    Person,
    Site,
    Ticket,
)
from .security import epoch

router = APIRouter(prefix="/v1/admin", tags=["사업장·사용자·단말"])


@router.get("/branding")
def read_brand(ctx: Admin = Depends(admin)):
    return branding.current(ctx.conn, ctx.org)


def site_values(data: Site, ctx: Admin):
    if data.model_version:
        ctx.contract.require("face")
    if data.offline_seconds:
        ctx.contract.require("offline")
    if data.model_version:
        needed(
            ctx.conn.execute(
                """SELECT 1 FROM model_versions WHERE org_id=%s AND version=%s
          AND NOT disabled AND approved_until>%s""",
                (ctx.org, data.model_version, epoch()),
            ).fetchone()
        )
    return (data.name, data.location, data.enabled, data.offline_seconds, data.model_version)


@router.get("/sites")
def sites(ctx: Admin = Depends(admin)):
    rows = ctx.conn.execute(
        """SELECT w.id,w.name,w.location,w.enabled,w.offline_seconds,w.model_version,w.revision,
        (SELECT count(*) FROM access_permissions a WHERE a.org_id=w.org_id AND a.site_id=w.id) AS people_count,
        (SELECT count(*) FROM devices d WHERE d.org_id=w.org_id AND d.site_id=w.id AND d.state!='wiped') AS device_count
        FROM workplaces w WHERE w.org_id=%s AND w.deleted_at IS NULL ORDER BY w.name""",
        (ctx.org,),
    ).fetchall()
    for row in rows:
        if not ctx.contract.has("people"):
            row["people_count"] = 0
        if not ctx.contract.has("kiosk"):
            row["device_count"] = 0
        if not ctx.contract.has("face"):
            row["model_version"] = None
        if not ctx.contract.has("offline"):
            row["offline_seconds"] = 0
    return rows


@router.post("/sites", status_code=201)
def create_site(data: Site, ctx: Admin = Depends(admin)):
    ctx.owner()
    if not ctx.contract.has("multi"):
        # Serialize simultaneous attempts to open the first site in a single-site account.
        ctx.conn.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,311))", (str(ctx.org),))
        if ctx.conn.execute(
            "SELECT 1 FROM workplaces WHERE org_id=%s AND deleted_at IS NULL LIMIT 1", (ctx.org,)
        ).fetchone():
            raise HTTPException(403, "이 기관에서는 사업장을 한 곳만 사용할 수 있습니다.")
    row = ctx.conn.execute(
        """INSERT INTO workplaces(name,location,enabled,offline_seconds,model_version,org_id)
        VALUES (%s,%s,%s,%s,%s,%s) RETURNING id""",
        (*site_values(data, ctx), ctx.org),
    ).fetchone()
    ctx.audit("site.created", row["id"], row["id"])
    return row


@router.put("/sites/{site_id}")
def update_site(site_id: UUID, data: Site, ctx: Admin = Depends(admin)):
    ctx.owner()
    old = ctx.workplace(site_id, lock=True)
    name, location, enabled, duration, model = site_values(data, ctx)
    # A temporary contract change must not erase a configured model or its lease.
    if not ctx.contract.has("face"):
        model = old["model_version"]
    if not ctx.contract.has("offline"):
        duration = old["offline_seconds"]
    values = (name, location, enabled, duration, model)
    if not data.enabled:
        ctx.conn.execute(
            """UPDATE application_portals SET enabled=false,kiosk_enabled=false,key_id=gen_random_uuid()
             WHERE org_id=%s AND site_id=%s""",
            (ctx.org, site_id),
        )
        ctx.conn.execute(
            "DELETE FROM operator_keys WHERE org_id=%s AND site_id=%s", (ctx.org, site_id)
        )
    if old["model_version"] != model:
        ctx.conn.execute(
            "DELETE FROM enrollment_tickets WHERE org_id=%s AND site_id=%s", (ctx.org, site_id)
        )
        ctx.conn.execute(
            """UPDATE device_credentials SET trusted_until=NULL,
                integrity_floor=GREATEST(integrity_floor,floor(extract(epoch FROM clock_timestamp()))::bigint)
                WHERE org_id=%s AND site_id=%s AND public_key IS NOT NULL AND approval_hash IS NOT NULL""",
            (ctx.org, site_id),
        )
    ctx.conn.execute(
        """UPDATE workplaces SET name=%s,location=%s,enabled=%s,offline_seconds=%s,
        model_version=%s,revision=revision+1 WHERE org_id=%s AND id=%s""",
        (*values, ctx.org, site_id),
    )
    ctx.audit("site.updated", site_id, site_id)
    return {"id": site_id}


@router.delete("/sites/{site_id}", status_code=204)
def remove_site(site_id: UUID, ctx: Admin = Depends(admin)):
    ctx.owner()
    ctx.workplace(site_id, lock=True)
    if ctx.conn.execute(
        "SELECT 1 FROM devices WHERE org_id=%s AND site_id=%s AND state!='wiped' LIMIT 1",
        (ctx.org, site_id),
    ).fetchone():
        raise HTTPException(409, "단말의 데이터 폐기 확인 후 삭제할 수 있습니다")
    if ctx.conn.execute(
        """SELECT 1 FROM applications WHERE org_id=%s AND site_id=%s AND
           (state='in_use' OR (state IN ('pending','approved') AND coalesce(deadline,pickup_until,ends)>%s)) LIMIT 1""",
        (ctx.org, site_id, epoch()),
    ).fetchone():
        raise HTTPException(409, "남아 있는 대관·방문·대여 신청을 먼저 처리해 주세요")
    ctx.conn.execute(
        "UPDATE applications SET contact_box=NULL WHERE org_id=%s AND site_id=%s",
        (ctx.org, site_id),
    )
    ctx.conn.execute(
        "DELETE FROM access_permissions WHERE org_id=%s AND site_id=%s", (ctx.org, site_id)
    )
    ctx.conn.execute(
        """UPDATE workplaces SET enabled=false,deleted_at=now(),name='삭제된 사업장',
                       location='',revision=revision+1 WHERE org_id=%s AND id=%s""",
        (ctx.org, site_id),
    )
    ctx.audit("site.removed", site_id, site_id)


def find_user(ctx: Admin, person: UUID):
    return needed(
        ctx.conn.execute(
            "SELECT * FROM users WHERE org_id=%s AND id=%s", (ctx.org, person)
        ).fetchone()
    )


@router.get("/people")
def people(
    site_id: UUID | None = None,
    q: str = Query("", max_length=80),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0, le=1000000),
    ctx: Admin = Depends(admin),
):
    ctx.contract.require("people")
    site = ctx.allow_site(site_id)
    rows = ctx.conn.execute(
        """SELECT u.id,u.name,u.employee_no,u.affiliation,u.enabled,count(*) OVER() AS total,
        COALESCE((SELECT json_agg(json_build_object('site_id',p.site_id,'site_name',w.name,
                     'enabled',p.enabled,'service_only',p.service_only,'starts',p.starts,'ends',p.ends,'basis',p.basis,
                     'local_enrolled',EXISTS (SELECT 1 FROM local_members l
                       WHERE (l.org_id,l.site_id,l.user_id)=(p.org_id,p.site_id,p.user_id)
                       AND NOT l.retired AND l.expires_at>extract(epoch FROM now())),
                     'enrolled',(f.version IS NOT NULL AND f.version IS NOT DISTINCT FROM w.model_version)
                       OR EXISTS (SELECT 1 FROM trial_face_templates ft
                         WHERE (ft.org_id,ft.site_id,ft.user_id)=(p.org_id,p.site_id,p.user_id)
                         AND ft.expires>extract(epoch FROM now())))
                     ORDER BY w.name)
                  FROM access_permissions p JOIN workplaces w ON (w.org_id,w.id)=(p.org_id,p.site_id)
                  LEFT JOIN face_templates f ON (f.org_id,f.site_id,f.user_id)=(p.org_id,p.site_id,p.user_id)
                  WHERE p.org_id=u.org_id AND p.user_id=u.id),'[]') AS permissions
        FROM users u WHERE u.org_id=%s AND (%s::uuid IS NULL OR EXISTS (
          SELECT 1 FROM access_permissions a WHERE a.org_id=u.org_id AND a.user_id=u.id AND a.site_id=%s))
        AND (strpos(lower(u.name),lower(%s))>0 OR strpos(lower(u.employee_no),lower(%s))>0 OR strpos(lower(u.affiliation),lower(%s))>0)
        ORDER BY (u.employee_no=%s) DESC,u.name,u.id LIMIT %s OFFSET %s""",
        (ctx.org, site, site, q, q, q, q, limit, offset),
    ).fetchall()
    if not ctx.contract.has("face"):
        for row in rows:
            for permission in row["permissions"]:
                permission.update(enrolled=False, local_enrolled=False, basis=None)
    return page(rows)


def page(rows: list[dict]):
    total = rows[0]["total"] if rows else 0
    for row in rows:
        row.pop("total")
    return {"items": rows, "total": total}


def grant(ctx: Admin, person: UUID, site: UUID, p: Permission):
    ctx.contract.require("people")
    ctx.allow_site(site)
    ctx.workplace(site, lock=True)
    find_user(ctx, person)
    if p.service_only is False:
        ctx.contract.require("face")
        ctx.owner()
    ctx.conn.execute(
        """INSERT INTO access_permissions(org_id,site_id,user_id,enabled,starts,ends,service_only)
       VALUES (%s,%s,%s,%s,%s,%s,COALESCE(%s::boolean,true)) ON CONFLICT (org_id,site_id,user_id)
       DO UPDATE SET enabled=excluded.enabled,starts=excluded.starts,ends=excluded.ends,
       service_only=COALESCE(%s::boolean,access_permissions.service_only)""",
        (ctx.org, site, person, p.enabled, p.starts, p.ends, p.service_only, p.service_only),
    )
    if not p.enabled:
        ctx.conn.execute(
            "DELETE FROM enrollment_tickets WHERE org_id=%s AND site_id=%s AND user_id=%s",
            (ctx.org, site, person),
        )
    ctx.bump(site)
    ctx.audit("permission.updated", person, site)


@router.post("/people", status_code=201)
def create_user(data: NewPerson, ctx: Admin = Depends(admin)):
    ctx.contract.require("people")
    ctx.owner()
    row = ctx.conn.execute(
        """INSERT INTO users(org_id,name,employee_no,affiliation,enabled) VALUES (%s,%s,%s,%s,%s)
                          RETURNING id""",
        (ctx.org, data.name, data.employee_no, data.affiliation, data.enabled),
    ).fetchone()
    grant(ctx, row["id"], data.site_id, data.permission)
    answers = check_answers(site_form(ctx, data.site_id, "signup"), data.form)
    store_signup(ctx, data.site_id, row["id"], answers)
    ctx.audit("person.created", row["id"], data.site_id)
    return row


def invalidate_memberships(ctx: Admin, person: UUID):
    ctx.conn.execute(
        """UPDATE workplaces SET revision=revision+1 WHERE org_id=%s AND id IN
                     (SELECT site_id FROM access_permissions WHERE org_id=%s AND user_id=%s)""",
        (ctx.org, ctx.org, person),
    )


@router.put("/people/{person_id}")
def update_user(person_id: UUID, data: Person, ctx: Admin = Depends(admin)):
    ctx.contract.require("people")
    ctx.owner()
    prior = find_user(ctx, person_id)
    protect_update(ctx, person_id, data.name, data.employee_no)
    if prior["enabled"] != data.enabled:
        invalidate_memberships(ctx, person_id)
        ctx.conn.execute(
            "DELETE FROM enrollment_tickets WHERE org_id=%s AND user_id=%s", (ctx.org, person_id)
        )
    ctx.conn.execute(
        "UPDATE users SET name=%s,employee_no=%s,affiliation=%s,enabled=%s WHERE org_id=%s AND id=%s",
        (data.name, data.employee_no, data.affiliation, data.enabled, ctx.org, person_id),
    )
    ctx.audit("person.updated", person_id)
    return {"id": person_id}


@router.delete("/people/{person_id}", status_code=204)
def delete_user(person_id: UUID, ctx: Admin = Depends(admin)):
    ctx.contract.require("people")
    ctx.owner()
    find_user(ctx, person_id)
    invalidate_memberships(ctx, person_id)
    ctx.conn.execute(
        "UPDATE local_members SET retired=true WHERE org_id=%s AND user_id=%s", (ctx.org, person_id)
    )
    ctx.conn.execute("DELETE FROM users WHERE org_id=%s AND id=%s", (ctx.org, person_id))
    ctx.audit("person.deleted", person_id)


@router.put("/people/{person_id}/sites/{site_id}", status_code=204)
def update_permission(
    person_id: UUID, site_id: UUID, data: Permission, ctx: Admin = Depends(admin)
):
    grant(ctx, person_id, site_id, data)


@router.delete("/people/{person_id}/sites/{site_id}", status_code=204)
def detach(person_id: UUID, site_id: UUID, ctx: Admin = Depends(admin)):
    ctx.contract.require("people")
    ctx.owner()
    ctx.workplace(site_id, lock=True)
    needed(
        ctx.conn.execute(
            "DELETE FROM access_permissions WHERE org_id=%s AND user_id=%s AND site_id=%s RETURNING user_id",
            (ctx.org, person_id, site_id),
        ).fetchone()
    )
    ctx.bump(site_id)
    end_local_registration(ctx, site_id, person_id)
    ctx.audit("permission.removed", person_id, site_id)


def end_local_registration(ctx: Admin, site: UUID, user: UUID):
    ctx.conn.execute(
        "UPDATE local_members SET retired=true WHERE org_id=%s AND site_id=%s AND user_id=%s",
        (ctx.org, site, user),
    )


@router.delete("/people/{person_id}/sites/{site_id}/face", status_code=204)
def erase_face(person_id: UUID, site_id: UUID, ctx: Admin = Depends(admin)):
    ctx.contract.require("face")
    ctx.allow_site(site_id)
    ctx.workplace(site_id, lock=True)
    key = (ctx.org, site_id, person_id)
    needed(
        ctx.conn.execute(
            """UPDATE access_permissions SET face_blocked=true,basis=NULL,basis_ref=NULL,basis_at=NULL
                              WHERE org_id=%s AND site_id=%s AND user_id=%s RETURNING user_id""",
            key,
        ).fetchone()
    )
    ctx.conn.execute(
        "DELETE FROM enrollment_tickets WHERE org_id=%s AND site_id=%s AND user_id=%s", key
    )
    ctx.conn.execute(
        "DELETE FROM face_templates WHERE org_id=%s AND site_id=%s AND user_id=%s", key
    )
    ctx.conn.execute(
        "DELETE FROM trial_face_templates WHERE org_id=%s AND site_id=%s AND user_id=%s", key
    )
    ctx.bump(site_id)
    end_local_registration(ctx, site_id, person_id)
    ctx.audit("face.erased", person_id, site_id)


@router.post("/people/{person_id}/sites/{site_id}/ticket")
def issue_ticket(person_id: UUID, site_id: UUID, data: Ticket, ctx: Admin = Depends(admin)):
    ctx.contract.require("face")
    ctx.allow_site(site_id)
    site = ctx.workplace(site_id, lock=True)
    person = find_user(ctx, person_id)
    device = needed(
        ctx.conn.execute(
            """SELECT d.id FROM devices d JOIN model_versions m ON m.org_id=d.org_id AND m.version=%s AND NOT m.disabled AND m.approved_until>%s JOIN device_credentials c ON
            (c.org_id,c.device_id)=(d.org_id,d.id)
            WHERE d.org_id=%s AND d.site_id=%s AND d.id=%s AND d.state='paired' AND NOT d.local_sync
            AND c.trusted_until>%s AND c.approved_model=%s AND c.approved_app=d.app_version""",
            (
                site["model_version"],
                epoch(),
                ctx.org,
                site_id,
                data.device_id,
                epoch(),
                site["model_version"],
            ),
        ).fetchone()
    )
    if not person["enabled"] or not site["enabled"]:
        raise HTTPException(409, "비활성 상태에서는 등록할 수 없습니다")
    needed(
        ctx.conn.execute(
            """UPDATE access_permissions SET basis=%s,basis_ref=%s,basis_at=now()
          WHERE org_id=%s AND site_id=%s AND user_id=%s AND enabled AND ends>%s RETURNING user_id""",
            (data.basis, data.basis_ref, ctx.org, site_id, person_id, epoch()),
        ).fetchone()
    )
    if data.share_org != ctx.contract.operations.face_sharing:
        raise HTTPException(409, "공유 범위가 변경되었습니다. 동의 범위를 확인하세요.")
    return store_ticket(
        ctx, site_id, person_id, device["id"], local=False, share_org=data.share_org
    )


@router.post("/people/{person_id}/sites/{site_id}/local-ticket")
def issue_local_ticket(
    person_id: UUID, site_id: UUID, data: DeviceTarget, ctx: Admin = Depends(admin)
):
    ctx.contract.require("face")
    """Authorize linking an existing service account to this attendance terminal only."""
    ctx.allow_site(site_id)
    site = ctx.workplace(site_id, lock=True)
    person = find_user(ctx, person_id)
    now = epoch()
    if not site["enabled"] or not person["enabled"]:
        raise HTTPException(409, "비활성 사용자는 연결할 수 없습니다")
    if not ctx.conn.execute(
        """SELECT 1 FROM devices d JOIN access_permissions p ON
        (d.org_id,d.site_id)=(p.org_id,p.site_id)
        WHERE d.org_id=%s AND d.site_id=%s AND d.id=%s AND d.local_sync
        AND d.state='paired' AND p.user_id=%s AND p.service_only AND p.enabled
        AND p.starts<=%s AND p.ends>%s AND NOT EXISTS (
            SELECT 1 FROM local_members l WHERE (l.org_id,l.site_id,l.user_id)=
            (p.org_id,p.site_id,p.user_id) AND NOT l.retired)""",
        (ctx.org, site_id, data.device_id, person_id, now, now),
    ).fetchone():
        raise HTTPException(409, "단말과 사용자의 출석 권한, 기기 등록 상태를 확인해 주세요")
    return store_ticket(ctx, site_id, person_id, data.device_id, local=True)


def store_ticket(
    ctx: Admin,
    site_id: UUID,
    person_id: UUID,
    device_id: UUID,
    *,
    local: bool,
    share_org: bool = False,
):
    code = f"{secrets.randbelow(10**10):010d}"
    ctx.conn.execute(
        """INSERT INTO enrollment_tickets(org_id,site_id,user_id,device_id,ticket_hash,expires_at,share_org)
        VALUES (%s,%s,%s,%s,%s,now()+interval '5 minutes',%s) ON CONFLICT(org_id,site_id,user_id) DO UPDATE SET
        device_id=excluded.device_id,ticket_hash=excluded.ticket_hash,expires_at=excluded.expires_at,local_attempts=0,share_org=excluded.share_org""",
        (
            ctx.org,
            site_id,
            person_id,
            device_id,
            ctx.cfg.mac("local-ticket" if local else "ticket", code.encode()),
            share_org,
        ),
    )
    ctx.audit("local.ticket" if local else "face.ticket", person_id, site_id)
    return {"ticket": code, "valid_seconds": 300}


@router.get("/devices")
def devices(site_id: UUID | None = None, ctx: Admin = Depends(admin)):
    ctx.contract.require("kiosk")
    site = ctx.allow_site(site_id)
    return ctx.conn.execute(
        """SELECT d.id,d.name,d.platform,d.purpose,d.local_sync,d.site_id,w.name AS site_name,d.app_version,d.model_version,
            d.state,d.health,d.memory_mb,d.last_seen,coalesce(d.last_seen>now()-interval '135 seconds',false) AS online,
            o.slug || '.' || a.login AS kiosk_login,
            CASE WHEN f.device_id IS NOT NULL THEN jsonb_build_object(
                'moveface',f.moveface,'status',f.status,'reason',f.reason,'expires',f.expires
            ) END AS face_approval,
            k.expires_at AS operator_expires,k.failures>=5 AS operator_locked,d.intake_paused,
            CASE WHEN d.help_at>%s AND w.enabled AND d.state='paired'
              THEN jsonb_build_object('id',d.help_id,'requested_at',d.help_at,
                    'language',d.help_language,'accepted',d.help_accepted) END AS assistance,
            c.trusted_until,encode(sha256(c.public_key),'hex') AS public_key_hash,c.approved_model
        FROM devices d JOIN workplaces w ON (w.org_id,w.id)=(d.org_id,d.site_id)
        JOIN device_credentials c ON (c.org_id,c.device_id)=(d.org_id,d.id)
        JOIN organizations o ON o.id=d.org_id
        LEFT JOIN kiosk_accounts a ON (a.org_id,a.device_id)=(d.org_id,d.id)
        LEFT JOIN kiosk_face_status f ON (f.org_id,f.site_id,f.device_id)=(d.org_id,d.site_id,d.id)
        LEFT JOIN operator_keys k ON (k.org_id,k.device_id)=(d.org_id,d.id)
        WHERE d.org_id=%s AND (%s::uuid IS NULL OR d.site_id=%s) AND w.deleted_at IS NULL
        ORDER BY w.name,d.name""",
        (epoch() - HELP_LIFETIME, ctx.org, site, site),
    ).fetchall()


@router.post("/devices/{device_id}/help", status_code=204)
def handle_help(device_id: UUID, data: HelpUpdate, ctx: Admin = Depends(admin)):
    ctx.contract.require("kiosk")
    row = needed(
        ctx.conn.execute(
            """SELECT site_id,help_id,help_at,help_accepted FROM devices
           WHERE org_id=%s AND id=%s AND state='paired' FOR UPDATE""",
            (ctx.org, device_id),
        ).fetchone()
    )
    site = ctx.allow_site(row["site_id"])
    if row["help_id"] != data.id or row["help_at"] <= epoch() - HELP_LIFETIME:
        raise HTTPException(409, "이미 종료된 호출입니다. 다시 확인해 주세요.")
    if data.action == "accept":
        if row["help_accepted"]:
            return
        ctx.conn.execute(
            "UPDATE devices SET help_accepted=true WHERE org_id=%s AND id=%s",
            (ctx.org, device_id),
        )
    else:
        if not row["help_accepted"]:
            raise HTTPException(409, "호출을 먼저 확인해 주세요.")
        ctx.conn.execute(
            """UPDATE devices SET help_id=NULL, help_language=NULL, help_at=NULL,
               help_accepted=false WHERE org_id=%s AND id=%s""",
            (ctx.org, device_id),
        )
    ctx.audit("device.help_" + data.action, device_id, site)


def create_device(ctx: Admin, data: NewDevice):
    require_purpose(ctx.contract, data.purpose)
    ctx.allow_site(data.site_id)
    ctx.workplace(data.site_id, lock=True)
    device = ctx.conn.execute(
        """INSERT INTO devices(org_id,site_id,name,platform,purpose)
                            VALUES (%s,%s,%s,%s,%s) RETURNING id""",
        (ctx.org, data.site_id, data.name, data.platform, data.purpose),
    ).fetchone()["id"]
    ctx.audit("device.created", device, data.site_id)
    return device


@router.post("/devices", status_code=201)
def new_device(data: NewDevice, ctx: Admin = Depends(admin)):
    return pairing(ctx, data.site_id, create_device(ctx, data))


@router.post("/devices/accounts", status_code=201)
def new_account(data: NewKiosk, ctx: Admin = Depends(admin)):
    device = create_device(ctx, data)
    ctx.audit("device.account_created", device, data.site_id)
    return save_account(ctx, data.site_id, device, data.account)


def account_target(ctx: Admin, device_id: UUID):
    ctx.contract.require("kiosk")
    site = needed(
        ctx.conn.execute(
            "SELECT site_id FROM devices WHERE org_id=%s AND id=%s", (ctx.org, device_id)
        ).fetchone()
    )["site_id"]
    ctx.allow_site(site)
    ctx.workplace(site, lock=True)
    row = needed(
        ctx.conn.execute(
            """SELECT d.*,a.login,a.password_hash,c.moveface FROM devices d
           JOIN device_credentials c ON (d.org_id,d.id)=(c.org_id,c.device_id)
           LEFT JOIN kiosk_accounts a
           ON (d.org_id,d.id)=(a.org_id,a.device_id)
           WHERE d.org_id=%s AND d.id=%s FOR UPDATE OF d""",
            (ctx.org, device_id),
        ).fetchone()
    )
    if row["state"] not in ("new", "paired", "blocked") or row["local_sync"]:
        raise HTTPException(409, "이 단말은 키오스크 계정을 변경할 수 없습니다.")
    require_purpose(ctx.contract, row["purpose"])
    return row


@router.put("/devices/{device_id}/account")
def set_account(device_id: UUID, data: KioskAccount, ctx: Admin = Depends(admin)):
    row = account_target(ctx, device_id)
    if row["login"] and row["login"] != data.login:
        raise HTTPException(409, "등록된 키오스크 아이디를 확인해 주세요.")
    action = "device.account_reset" if row["login"] else "device.account_created"
    ctx.audit(action, device_id, row["site_id"])
    return save_account(ctx, row["site_id"], device_id, data)


@router.post("/devices/{device_id}/replace", status_code=201)
def replace_device(device_id: UUID, data: KioskReplacement, ctx: Admin = Depends(admin)):
    row = account_target(ctx, device_id)
    if row["login"] != data.login or row["state"] not in ("paired", "blocked"):
        raise HTTPException(409, "교체할 키오스크와 계정을 다시 확인해 주세요.")
    if data.platform == "windows" and row["purpose"] != "attendance":
        raise HTTPException(422, "Windows 키오스크는 출석 체크만 지원합니다.")
    if row["moveface"] and data.platform != "ios":
        raise HTTPException(422, "무브페이스는 전용 iOS 기기로만 교체할 수 있습니다.")
    require_new_password(row["password_hash"], data.password)
    # Retire the old identity and any grants before exposing the new login.
    # Both changes, including the forced wipe, roll back if creation fails.
    command(device_id, DeviceCommand(command="wipe"), ctx)
    replacement = NewDevice(
        name=row["name"], site_id=row["site_id"], purpose=row["purpose"], platform=data.platform
    )
    device = create_device(ctx, replacement)
    ctx.audit("device.account_replaced", device, row["site_id"])
    account = save_account(ctx, row["site_id"], device, data)
    if row["moveface"]:
        ctx.conn.execute(
            "UPDATE device_credentials SET moveface=true WHERE org_id=%s AND device_id=%s",
            (ctx.org, device),
        )
    return account


@router.post("/devices/{device_id}/command")
def command(device_id: UUID, data: DeviceCommand, ctx: Admin = Depends(admin)):
    ctx.contract.require("kiosk")
    row = needed(
        ctx.conn.execute(
            "SELECT * FROM devices WHERE org_id=%s AND id=%s FOR UPDATE", (ctx.org, device_id)
        ).fetchone()
    )
    site = row["site_id"]
    state = row["state"]
    ctx.audit("device." + data.command, device_id, site)
    if data.command == "reissue" and state == "new":
        if ctx.conn.execute(
            "SELECT 1 FROM kiosk_accounts WHERE org_id=%s AND device_id=%s",
            (ctx.org, device_id),
        ).fetchone():
            raise HTTPException(409, "키오스크 계정의 비밀번호를 재설정해 주세요.")
        return pairing(ctx, site, device_id)
    target = {
        ("block", "paired"): "blocked",
        ("resume", "blocked"): "paired",
        ("wipe", "new"): "wiped",
        ("wipe", "paired"): "wipe",
        ("wipe", "blocked"): "wipe",
    }.get((data.command, state))
    if not target:
        raise HTTPException(409, "현재 상태에서 실행할 수 없습니다")
    ctx.conn.execute(
        """UPDATE devices SET state=%s, help_id=NULL,help_at=NULL,help_language=NULL,
           help_accepted=false WHERE org_id=%s AND id=%s""",
        (target, ctx.org, device_id),
    )
    ctx.conn.execute(
        """UPDATE device_credentials SET trusted_until=NULL,pairing_hash=NULL,
                        integrity_floor=GREATEST(integrity_floor,floor(extract(epoch FROM clock_timestamp()))::bigint),
                        pairing_until=NULL WHERE org_id=%s AND device_id=%s""",
        (ctx.org, device_id),
    )
    ctx.conn.execute(
        "DELETE FROM enrollment_tickets WHERE org_id=%s AND device_id=%s", (ctx.org, device_id)
    )
    ctx.conn.execute(
        "DELETE FROM operator_keys WHERE org_id=%s AND device_id=%s", (ctx.org, device_id)
    )
    if data.command == "wipe":
        ctx.conn.execute(
            "UPDATE kiosk_accounts SET password_hash=NULL WHERE org_id=%s AND device_id=%s",
            (ctx.org, device_id),
        )
    return {"state": target}
