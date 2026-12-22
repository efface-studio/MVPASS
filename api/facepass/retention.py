"""Owner-only expiry of consent-scoped local reports. Preview is read-only."""

import hmac
import os
from uuid import uuid5

import psycopg
from psycopg.conninfo import conninfo_to_dict
from psycopg.rows import dict_row

from .db import bind
from .security import Settings
from .visits import visit_seal


def expire_local(slug: str, *, apply: bool = False, limit: int = 100) -> dict[str, int]:
    if not 1 <= limit <= 500:
        raise ValueError("한 번에 1~500명을 처리할 수 있습니다")
    cfg = Settings.load()
    owner = os.environ["FP_ADMIN_URL"]
    admin = conninfo_to_dict(owner)
    service = conninfo_to_dict(cfg.database)
    if any(admin.get(k) != service.get(k) for k in ("host", "port", "dbname")):
        raise ValueError("관리자와 서비스의 DB가 다릅니다")
    totals = {"bindings": 0, "visits": 0, "permissions": 0, "profiles": 0}
    with psycopg.connect(owner if apply else cfg.database, row_factory=dict_row) as db:
        if not apply:
            db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        db.execute("SET LOCAL search_path TO fp,pg_catalog")
        db.execute("SET LOCAL lock_timeout TO '4s'")
        org = db.execute("SELECT fp.resolve_org(%s) AS id", (slug,)).fetchone()["id"]
        if not org:
            raise ValueError("조직을 확인하세요")
        bind(db, org)
        now = db.execute("SELECT floor(extract(epoch FROM now()))::bigint AS time").fetchone()[
            "time"
        ]
        if apply:
            db.execute(
                "SELECT pg_advisory_xact_lock(hashtextextended(%s,0))", (f"retention/{org}",)
            )
        expired = db.execute(
            """SELECT site_id,user_id,device_id,local_id,created_here,expires_at
                FROM local_members WHERE org_id=%s AND expires_at<=%s
                ORDER BY expires_at,site_id,device_id,local_id LIMIT %s""",
            (org, now, limit),
        ).fetchall()
        if apply and expired:
            sites = list({r["site_id"] for r in expired})
            db.execute(
                """SELECT id FROM workplaces WHERE org_id=%s AND id=ANY(%s)
                       ORDER BY id FOR UPDATE""",
                (org, sites),
            )
        actor = uuid5(org, "facepass/retention")
        affected = set()
        detached = set()
        for row in expired:
            site, device, user, ref = (
                row[k] for k in ("site_id", "device_id", "user_id", "local_id")
            )
            key = (org, site, device, user)
            # Reconstruct the deterministic event ID to distinguish two consent
            # periods on the very same account and terminal. Never erase an
            # operator entry, a reservation, or another kiosk's check-in.
            visits = db.execute(
                """SELECT * FROM visits WHERE org_id=%s AND site_id=%s
                   AND device_id=%s AND user_id=%s AND method IN ('local_face','local_operator')""",
                key,
            ).fetchall()
            ids = []
            for v in visits:
                if not hmac.compare_digest(v["seal"], visit_seal(cfg, v)):
                    raise RuntimeError("출석 기록 무결성 검증 실패. 전체 작업을 취소했습니다")
                if uuid5(device, f"{ref}/{v['moment']}") == v["event_id"]:
                    ids.append(v["id"])
            totals["bindings"] += 1
            totals["visits"] += len(ids)
            # Only remove an automatically generated, expired permission with
            # no independent authorization or replacement enrollment.
            owned = (
                row["created_here"]
                and db.execute(
                    """
                SELECT 1 FROM access_permissions p WHERE p.org_id=%s AND p.site_id=%s AND p.user_id=%s
                  AND p.basis IS NULL AND p.service_only AND p.ends<=%s
                  AND NOT EXISTS (SELECT 1 FROM local_members l WHERE
                  (l.org_id,l.site_id,l.user_id)=(p.org_id,p.site_id,p.user_id) AND l.expires_at>%s)
                """,
                    (org, site, user, row["expires_at"], now),
                ).fetchone()
            )
            if owned:
                detached.add((site, user))
            if not apply:
                continue
            if ids:
                deleted = db.execute(
                    """DELETE FROM visits WHERE org_id=%s AND site_id=%s
                        AND device_id=%s AND user_id=%s AND id=ANY(%s)
                        AND method IN ('local_face','local_operator')""",
                    (*key, ids),
                ).rowcount
                if deleted != len(ids):
                    raise RuntimeError("출석 기록 동시 변경")
            done = db.execute(
                """DELETE FROM local_members WHERE org_id=%s AND site_id=%s AND device_id=%s
                AND user_id=%s AND local_id=%s AND expires_at<=%s""",
                (*key, ref, now),
            ).rowcount
            if done != 1:
                raise RuntimeError("기기 연결 동시 변경")
            affected.add((site, device))
        for site, user in sorted(detached):
            totals["permissions"] += 1
            if apply:
                removed = db.execute(
                    """DELETE FROM access_permissions WHERE org_id=%s AND site_id=%s
                AND user_id=%s AND service_only AND basis IS NULL AND ends<=%s""",
                    (org, site, user, now),
                ).rowcount
                if removed != 1:
                    raise RuntimeError("사용자 권한 동시 변경")
        for user in {user for _, user in detached}:
            memberships = db.execute(
                "SELECT site_id FROM access_permissions WHERE org_id=%s AND user_id=%s", (org, user)
            ).fetchall()
            if any((r["site_id"], user) not in detached for r in memberships):
                continue
            totals["profiles"] += 1
            if apply:
                removed = db.execute(
                    """DELETE FROM users u WHERE u.org_id=%s AND u.id=%s AND NOT EXISTS
                    (SELECT 1 FROM access_permissions p WHERE (p.org_id,p.user_id)=(u.org_id,u.id))""",
                    (org, user),
                ).rowcount
                if removed != 1:
                    raise RuntimeError("사용자 동시 변경")
        for site, device in affected:
            db.execute(
                "UPDATE devices SET local_revision=local_revision+1 WHERE org_id=%s AND site_id=%s AND id=%s",
                (org, site, device),
            )
            db.execute(
                """INSERT INTO audit_logs(org_id,site_id,actor_id,action,target_id)
                          VALUES(%s,%s,%s,'local.expired',%s)""",
                (org, site, actor, device),
            )
    return totals
