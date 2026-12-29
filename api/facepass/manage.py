"""Database-owner tasks. Never pass the migration credentials into the web process."""

import argparse
import getpass
import hashlib
import os
import re
import secrets
import sys
from pathlib import Path
from uuid import UUID

import psycopg
from argon2 import PasswordHasher
from psycopg import sql
from psycopg.conninfo import conninfo_to_dict
from psycopg.rows import dict_row

from .db import bind
from .features import DEFAULTS
from .schema import MIN_PASSWORD_LENGTH, valid_password
from .security import Settings, log_seal

MIGRATIONS = Path(__file__).resolve().parent.parent / "migrations"


def migrate() -> None:
    dsn = conninfo_to_dict(os.environ["FP_DATABASE_URL"])
    if dsn.get("user") != "facepass_app" or not dsn.get("password"):
        raise RuntimeError("제한 계정의 접속 정보를 확인하세요")
    with psycopg.connect(os.environ["FP_ADMIN_URL"]) as db:
        db.execute("SELECT pg_advisory_xact_lock(7714410)")
        if not db.execute("SELECT 1 FROM pg_roles WHERE rolname='facepass_app'").fetchone():
            db.execute(
                sql.SQL(
                    "CREATE ROLE facepass_app LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS PASSWORD {}"
                ).format(sql.Literal(dsn["password"]))
            )
        role = db.execute(
            "SELECT rolcanlogin FROM pg_roles WHERE rolname='facepass_control'"
        ).fetchone()
        if not role:
            db.execute("CREATE ROLE facepass_control NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS")
        if os.getenv("FP_CONTROL_URL") and (not role or not role[0]):
            control = conninfo_to_dict(os.environ["FP_CONTROL_URL"])
            if control.get("user") != "facepass_control" or len(control.get("password", "")) < 24:
                raise RuntimeError("운영자 전용 DB 계정 설정을 확인하세요.")
            db.execute(
                sql.SQL("ALTER ROLE facepass_control LOGIN PASSWORD {}").format(
                    sql.Literal(control["password"])
                )
            )
        db.execute("""CREATE TABLE IF NOT EXISTS public.facepass_migrations (
                      name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz DEFAULT now())""")
        for path in sorted(MIGRATIONS.glob("*.sql")):
            checksum = hashlib.sha256(path.read_bytes()).hexdigest()
            prior = db.execute(
                "SELECT checksum FROM public.facepass_migrations WHERE name=%s", (path.name,)
            ).fetchone()
            if prior:
                if prior[0] != checksum:
                    raise RuntimeError(f"적용된 마이그레이션을 수정할 수 없습니다. {path.name}")
                continue
            db.execute(path.read_text())
            db.execute(
                "INSERT INTO public.facepass_migrations(name,checksum) VALUES (%s,%s)",
                (path.name, checksum),
            )
            print(f"{path.name} 적용 완료")


def create_admin(
    slug: str,
    login: str,
    password: str,
    role: str = "owner",
    site: UUID | None = None,
    name: str | None = None,
):
    if not all(
        re.fullmatch(r"[a-zA-Z0-9._-]{1,64}", v) for v in (slug, login)
    ) or not valid_password(login, password):
        raise ValueError(
            f"조직 코드와 계정은 영문·숫자·._- 64자 이내, 비밀번호는 계정과 다른 {MIN_PASSWORD_LENGTH}~256자여야 합니다"
        )
    if (role == "owner") != (site is None):
        raise ValueError("사업장 관리자와 조회 담당자는 사업장 ID가 필요합니다")
    digest = PasswordHasher().hash(password)
    with psycopg.connect(os.environ["FP_ADMIN_URL"]) as db:
        if name:
            db.execute(
                "INSERT INTO fp.organizations(slug,name,features) VALUES(%s,%s,%s)",
                (slug, name, list(DEFAULTS)),
            )
        row = db.execute("SELECT fp.resolve_org(%s)", (slug,)).fetchone()
        if not row or row[0] is None:
            raise ValueError("조직을 먼저 생성하세요")
        org = row[0]
        bind(db, org)
        admin = db.execute(
            """INSERT INTO fp.admins(org_id,login,password_hash,role,site_id)
                         VALUES (%s,%s,%s,%s,%s) RETURNING id""",
            (org, login, digest, role, site),
        ).fetchone()[0]
        db.execute(
            "INSERT INTO fp.audit_logs(org_id,site_id,actor_id,action,target_id) VALUES (%s,%s,%s,'admin.created',%s)",
            (org, site, admin, admin),
        )
        return org


def create_operator(login: str, password: str, *, account_manager: bool = False):
    if not re.fullmatch(r"[a-zA-Z0-9._-]{1,64}", login) or not valid_password(login, password):
        raise ValueError(
            f"운영자 아이디와 아이디가 아닌 {MIN_PASSWORD_LENGTH}~256자의 비밀번호가 필요합니다."
        )
    digest = PasswordHasher().hash(password)
    with psycopg.connect(os.environ["FP_ADMIN_URL"]) as db:
        db.execute("SELECT pg_advisory_xact_lock(7714461)")
        operator = db.execute(
            """INSERT INTO control.operators(login,password_hash,account_manager)
             VALUES (%s,%s,%s OR NOT EXISTS (
                SELECT FROM control.operators WHERE enabled AND account_manager))
             RETURNING id""",
            (login, digest, account_manager),
        ).fetchone()[0]
        db.execute(
            "INSERT INTO control.changes(operator_id,action) VALUES(%s,'operator.created')",
            (operator,),
        )
        return operator


def operator_recovery(login: str) -> str:
    code = secrets.token_urlsafe(24)
    with psycopg.connect(os.environ["FP_ADMIN_URL"]) as db:
        row = db.execute(
            "SELECT id FROM control.operators WHERE enabled AND login=%s FOR UPDATE", (login,)
        ).fetchone()
        if not row:
            raise ValueError("사용 중인 운영자 계정이 아닙니다.")
        db.execute(
            """INSERT INTO control.operator_codes(operator_id,digest,expires_at)
            VALUES(%s,%s,now()+interval '15 minutes') ON CONFLICT(operator_id)
            DO UPDATE SET digest=excluded.digest, expires_at=excluded.expires_at""",
            (row[0], hashlib.sha256(code.encode()).digest()),
        )
        db.execute(
            "INSERT INTO control.changes(operator_id,action) VALUES(%s,'operator.recovery_issued')",
            (row[0],),
        )
    return code


def local_attendance(slug: str, device: UUID) -> None:
    """Explicitly commission an unpaired iOS device as a report-only source."""
    with psycopg.connect(os.environ["FP_ADMIN_URL"]) as conn:
        org = conn.execute("SELECT fp.resolve_org(%s)", (slug,)).fetchone()[0]
        if not org:
            raise ValueError("조직을 확인하세요")
        bind(conn, org)
        target = conn.execute(
            """UPDATE fp.devices SET local_sync=true WHERE org_id=%s AND id=%s
            AND platform IN ('ios','ipados') AND state='new' AND purpose='attendance' RETURNING site_id""",
            (org, device),
        ).fetchone()
        if not target:
            raise ValueError("연결 전 iOS 출석 단말에만 설정할 수 있습니다")
        conn.execute(
            """INSERT INTO fp.audit_logs(org_id,site_id,actor_id,action,target_id)
            VALUES(%s,%s,%s,'device.local_sync',%s)""",
            (org, target[0], device, device),
        )


def verify_logs(slug: str) -> None:
    from .visit_review import change_seal
    from .visits import visit_seal

    cfg = Settings.load()
    with psycopg.connect(cfg.database, row_factory=dict_row) as db:
        org = db.execute("SELECT fp.resolve_org(%s) AS id", (slug,)).fetchone()["id"]
        if not org:
            raise ValueError("조직을 찾을 수 없습니다")
        bind(db, org)
        count = 0
        with db.cursor(name="verify_logs") as cursor:
            for record in cursor.execute("SELECT * FROM fp.access_logs"):
                if record["seal"] != log_seal(cfg, record):
                    raise RuntimeError(f"무결성 오류 {record['id']}")
                count += 1
        print(f"인증 기록 {count}건의 무결성 확인 완료")
        count = 0
        with db.cursor(name="verify_visits") as cursor:
            for record in cursor.execute("SELECT * FROM fp.visits"):
                if record["seal"] != visit_seal(cfg, record):
                    raise RuntimeError(f"출석·이용 무결성 오류 {record['id']}")
                count += 1
        print(f"출석·이용 기록 {count}건의 무결성 확인 완료")
        with db.cursor(name="verify_changes") as cursor:
            for row in cursor.execute("SELECT * FROM fp.visit_changes"):
                if row["seal"] != change_seal(cfg, row):
                    raise RuntimeError(f"정정 무결성 오류 {row['visit_id']}")
        if db.execute("""SELECT 1 FROM fp.visits v LEFT JOIN LATERAL (
                    SELECT max(revision) latest,count(*) entries, bool_or(revision=v.revision AND action='void') voided
                    FROM fp.visit_changes c WHERE (c.org_id,c.site_id,c.visit_id)=(v.org_id,v.site_id,v.id)
                    ) c ON true WHERE c.entries<>v.revision OR coalesce(c.latest,0)<>v.revision OR
                    coalesce(c.voided,false)<>v.voided LIMIT 1""").fetchone():
            raise RuntimeError("출석 기록의 정정 상태가 일치하지 않습니다.")


def main():
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("migrate")
    platform = commands.add_parser("platform", help="MVPASS 서비스 운영자 등록")
    platform.add_argument("login")
    platform.add_argument(
        "--account-manager", action="store_true", help="다른 운영자 계정 관리 허용"
    )
    recover = commands.add_parser(
        "operator-recovery", help="본인 확인 후 운영자 로그인 복구 코드 발급"
    )
    recover.add_argument("login")
    admin = commands.add_parser("admin")
    admin.add_argument("organization")
    admin.add_argument("login")
    admin.add_argument("--new-org-name")
    admin.add_argument("--role", choices=["owner", "manager", "auditor"], default="owner")
    admin.add_argument("--site", type=UUID)
    local = commands.add_parser("local-device")
    local.add_argument("organization")
    local.add_argument("id", type=UUID)
    expiry = commands.add_parser("expire-local", help="기한이 지난 단말 연동 및 출석 기록 확인")
    expiry.add_argument("organization")
    expiry.add_argument("--limit", type=int, default=100)
    expiry.add_argument("--apply", action="store_true", help="실제 만료 처리 (기본은 조회만)")
    requests = commands.add_parser(
        "expire-applications", help="이용 종료 후 30일 지난 신청자 정보 정리"
    )
    requests.add_argument("organization")
    requests.add_argument("--limit", type=int, default=500)
    requests.add_argument("--apply", action="store_true")
    check = commands.add_parser("verify")
    check.add_argument("organization")
    args = parser.parse_args()
    if args.command == "migrate":
        migrate()
    elif args.command == "local-device":
        local_attendance(args.organization, args.id)
    elif args.command == "expire-applications":
        from .applications import clear_expired

        if not 1 <= args.limit <= 10000:
            parser.error("--limit은 1에서 10000까지 입력해 주세요")
        with psycopg.connect(os.environ["FP_DATABASE_URL"], row_factory=dict_row) as db:
            org = db.execute("SELECT fp.resolve_org(%s) AS id", (args.organization,)).fetchone()[
                "id"
            ]
            if not org:
                parser.error("조직을 찾을 수 없습니다")
            bind(db, org)
            count = clear_expired(db, org, apply=args.apply, limit=args.limit)
        print("신청자 정보 파기" if args.apply else "파기 대상 미리보기 (변경 없음)", count, "건")
    elif args.command == "expire-local":
        from .retention import expire_local

        totals = expire_local(args.organization, limit=args.limit, apply=args.apply)
        print("만료 처리 완료" if args.apply else "삭제 대상 미리보기 (변경 없음)")
        print(
            "연결 {bindings}건, 출석 {visits}건, 권한 {permissions}건, 사용자 {profiles}명".format(
                **totals
            )
        )
    elif args.command == "operator-recovery":
        if not sys.stdin.isatty() or not sys.stdout.isatty():
            parser.error("대화형 터미널에서만 발급할 수 있습니다.")
        if input("본인 확인을 마친 운영자 아이디를 다시 입력하세요. ") != args.login:
            parser.error("아이디가 다릅니다.")
        print("15분 안에 한 번만 쓸 수 있습니다.", operator_recovery(args.login))
    elif args.command == "verify":
        verify_logs(args.organization)
    else:
        password = getpass.getpass(f"새 비밀번호 ({MIN_PASSWORD_LENGTH}자 이상) ")
        if getpass.getpass("비밀번호 확인 ") != password:
            raise ValueError("두 비밀번호가 다릅니다")
        if args.command == "platform":
            create_operator(args.login, password, account_manager=args.account_manager)
            print("MVPASS 운영자를 등록했습니다.")
            return
        create_admin(
            args.organization, args.login, password, args.role, args.site, args.new_org_name
        )
        print("관리자 계정을 등록했습니다")


if __name__ == "__main__":
    main()
