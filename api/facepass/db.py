from collections.abc import Generator
from dataclasses import dataclass, field
from uuid import UUID

from fastapi import HTTPException, Request
from psycopg import Connection
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from .features import Contract
from .security import Settings


def build_pool(settings: Settings, control_url: str | None = None) -> ConnectionPool:
    required = "facepass_control" if control_url else "facepass_app"
    pool = ConnectionPool(
        control_url or settings.database,
        min_size=1,
        max_size=4 if control_url else 10,
        open=False,
        timeout=5,
        kwargs={
            "row_factory": dict_row,
            "options": "-c search_path=fp,pg_catalog -c statement_timeout=8000 -c lock_timeout=4000",
        },
    )
    pool.open(wait=True, timeout=10)
    with pool.connection() as conn:
        role = conn.execute(
            "SELECT current_user AS name, rolsuper, rolbypassrls FROM pg_roles WHERE rolname=current_user"
        ).fetchone()
        if not role or role["name"] != required or role["rolsuper"] or role["rolbypassrls"]:
            raise RuntimeError(f"제한된 {required} 계정이 필요합니다")
    return pool


def connection(request: Request) -> Generator[Connection]:
    with request.app.state.pool.connection() as conn:
        yield conn


def bind(conn: Connection, org: UUID, site: UUID | None = None) -> None:
    conn.execute(
        "SELECT set_config('fp.org',%s,true),set_config('fp.site',%s,true)",
        (str(org), str(site) if site else ""),
    )


def needed(row):
    if row is None:
        raise HTTPException(404, "등록 정보를 찾을 수 없습니다")
    return row


@dataclass
class Scope:
    conn: Connection
    cfg: Settings
    org: UUID
    actor: UUID
    site: UUID | None
    contract: Contract = field(kw_only=True)

    def audit(self, action: str, target: UUID | None = None, site: UUID | None = None) -> None:
        self.conn.execute(
            """INSERT INTO audit_logs(org_id,site_id,actor_id,action,target_id)
                             VALUES (%s,%s,%s,%s,%s)""",
            (self.org, site or self.site, self.actor, action, target),
        )

    def bump(self, site: UUID) -> None:
        self.conn.execute(
            "UPDATE workplaces SET revision=revision+1 WHERE org_id=%s AND id=%s", (self.org, site)
        )

    def workplace(self, site: UUID, *, lock: bool = False):
        q = "SELECT * FROM workplaces WHERE org_id=%s AND id=%s AND deleted_at IS NULL"
        if lock:
            q += " FOR UPDATE"
        return needed(self.conn.execute(q, (self.org, site)).fetchone())
