"""Shared member eligibility for web sessions, passes and native terminals."""

from uuid import UUID, uuid4

from fastapi import HTTPException

from .auth import passwords
from .db import Scope
from .schema import MemberCredentials
from .security import epoch

ACTIVE = """
    JOIN organizations o ON o.id=m.org_id
    JOIN users u ON (u.org_id,u.id)=(m.org_id,m.user_id)
    JOIN workplaces w ON (w.org_id,w.id)=(m.org_id,m.site_id)
    JOIN access_permissions p ON (p.org_id,p.site_id,p.user_id)=(m.org_id,m.site_id,m.user_id)
    WHERE o.enabled AND u.enabled AND w.enabled AND w.deleted_at IS NULL AND p.enabled
    AND p.starts<=%(now)s AND p.ends>%(now)s AND m.org_id=%(org)s
"""


LIVE = (
    """ JOIN member_sessions s ON
    (s.org_id,s.site_id,s.account_id)=(m.org_id,m.site_id,m.id)
    """
    + ACTIVE
    + """
    AND (s.oauth_provider IS NULL OR (
        s.oauth_epoch=o.oauth_epoch AND ('oauth_'||s.oauth_provider)=ANY(o.features)
        AND EXISTS (SELECT 1 FROM oauth_available a
            WHERE a.provider=s.oauth_provider AND a.revision=s.oauth_revision)))
    AND s.login_epoch=o.login_epoch AND s.expires_at>%(now)s
    AND s.issued_at+o.member_hours*3600>%(now)s
"""
)


class LoginTaken(HTTPException):
    def __init__(self):
        super().__init__(409, "이미 사용 중인 회원 아이디입니다. 다른 아이디를 입력해 주세요.")


def issue_member(ctx: Scope, site: UUID, user: UUID, credentials: MemberCredentials) -> None:
    """Link only to the newly created user and permission in the caller's transaction."""
    ctx.contract.require("member")
    account = ctx.conn.execute(
        """INSERT INTO web_members(org_id,site_id,id,user_id,login,password_hash,requested_at)
           VALUES(%s,%s,%s,%s,%s,%s,%s)
           ON CONFLICT (org_id,login) DO NOTHING RETURNING id""",
        (
            ctx.org,
            site,
            uuid4(),
            user,
            credentials.login.lower(),
            passwords.hash(credentials.password),
            epoch(),
        ),
    ).fetchone()
    if not account:
        raise LoginTaken()
    ctx.audit("membership.issued", user, site)
