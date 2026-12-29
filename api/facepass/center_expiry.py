"""Purge abandoned enrollments even on quiet or suspended branches."""

import asyncio
import logging

import psycopg
from psycopg_pool import PoolTimeout

from .center_usage import close_elapsed
from .db import bind
from .security import epoch

logger = logging.getLogger(__name__)


def expire(pool, control):
    # Control may enumerate contracts, but has no access to member records.
    with control.connection() as conn:
        conn.execute("DELETE FROM control.inquiries WHERE expires_at<=now()")
        conn.execute("DELETE FROM control.attempts WHERE reset_at<=now()")
        conn.execute("DELETE FROM control.operator_codes WHERE expires_at<=now()")
        orgs = conn.execute("SELECT id FROM fp.organizations").fetchall()
    removed = 0
    for row in orgs:
        with pool.connection() as conn:
            bind(conn, row["id"])
            now = epoch()
            close_elapsed(conn, row["id"], now)
            conn.execute(
                "DELETE FROM signup_receipts WHERE org_id=%s AND expires_at<=%s", (row["id"], now)
            )
            conn.execute(
                "DELETE FROM trial_face_templates WHERE org_id=%s AND expires<=%s",
                (row["id"], now),
            )
            conn.execute(
                "DELETE FROM member_oauth_flows WHERE org_id=%s AND expires_at<=%s",
                (row["id"], now),
            )
            conn.execute(
                "DELETE FROM center_drafts WHERE org_id=%s AND expires_at<=%s", (row["id"], now)
            )
            conn.execute(
                "DELETE FROM room_invitations WHERE org_id=%s AND expires_at<=%s", (row["id"], now)
            )
            conn.execute(
                "DELETE FROM room_party_drafts WHERE org_id=%s AND expires_at<=%s", (row["id"], now)
            )
            conn.execute(
                "DELETE FROM desk_results WHERE org_id=%s AND expires<=%s", (row["id"], now)
            )
            removed += conn.execute(
                "DELETE FROM center_pending WHERE org_id=%s AND expires_at<=%s", (row["id"], now)
            ).rowcount
            removed += conn.execute(
                """DELETE FROM web_members WHERE org_id=%s AND user_id IS NULL AND requested_at+pending_days*86400<=%s""",
                (row["id"], now),
            ).rowcount
    return removed


async def run(pool, control):
    while True:
        try:
            await asyncio.to_thread(expire, pool, control)
        except (psycopg.Error, PoolTimeout):
            logger.warning("가입 대기 정보 파기를 다음 주기에 재시도합니다.")
        await asyncio.sleep(60)
