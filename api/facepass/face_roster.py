"""Enrollment selection shared by roster sync and signed attendance decisions."""

from uuid import UUID

from .db import Scope, bind
from .security import epoch


def eligible(
    ctx: Scope, model: str, purpose: str, *, candidate: UUID | None = None, since: int | None = None
):
    # Only this read may span workplaces. Both sides are anchored to the
    # authenticated organization and the destination always comes from pairing.
    shared = ctx.contract.operations.face_sharing
    if shared:
        bind(ctx.conn, ctx.org)
    columns = "f.nonce,f.ciphertext," if candidate is None else ""
    limit = (
        "ORDER BY f.user_id"
        if candidate is None
        else "ORDER BY (f.user_id=%(candidate)s) DESC,f.user_id LIMIT 2"
    )
    rows = ctx.conn.execute(
        f"""SELECT {columns} f.site_id,f.user_id,
            greatest(p.starts,src.starts) AS starts,least(p.ends,src.ends) AS ends
        FROM access_permissions p
        JOIN users u ON (u.org_id,u.id)=(p.org_id,p.user_id)
        JOIN LATERAL (
            SELECT ft.* FROM face_templates ft
            WHERE ft.org_id=p.org_id AND ft.user_id=p.user_id AND ft.version=%(model)s
              AND (ft.site_id=p.site_id OR (%(shared)s AND ft.share_org))
            ORDER BY (ft.site_id=p.site_id) DESC,ft.enrolled_at DESC,ft.site_id LIMIT 1
        ) f ON true
        JOIN access_permissions src ON (src.org_id,src.site_id,src.user_id)=(p.org_id,f.site_id,p.user_id)
        JOIN workplaces w ON (w.org_id,w.id)=(src.org_id,src.site_id)
        WHERE p.org_id=%(org)s AND p.site_id=%(site)s AND u.enabled AND p.enabled
        AND NOT p.face_blocked AND src.enabled AND NOT src.face_blocked AND src.basis IS NOT NULL
        AND w.enabled AND w.deleted_at IS NULL AND w.model_version=%(model)s
        AND least(p.ends,src.ends)>%(since)s AND greatest(p.starts,src.starts)<least(p.ends,src.ends)
        AND (%(purpose)s!='access' OR (NOT p.service_only AND NOT src.service_only))
        {limit}""",
        dict(
            org=ctx.org,
            site=ctx.site,
            model=model,
            purpose=purpose,
            shared=shared,
            since=since if since is not None else epoch(),
            candidate=candidate,
        ),
    ).fetchall()
    if shared:
        bind(ctx.conn, ctx.org, ctx.site)
    return rows
