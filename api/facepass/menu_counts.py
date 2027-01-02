"""Actionable queues for the navigation, independent of list filters and pagination."""

from uuid import UUID

from fastapi import APIRouter, Depends

from .auth import Admin, admin
from .platform_console import Operator, operator
from .security import epoch

router = APIRouter(tags=["메뉴별 확인할 업무"])


@router.get("/v1/admin/menu-counts")
def admin_counts(site_id: UUID | None = None, ctx: Admin = Depends(admin)) -> dict[str, int]:
    site = ctx.allow_site(site_id)
    if ctx.role == "auditor":
        return {}

    # Automatic event waitlists do not require staff approval. Count only
    # unacknowledged promotions, still-open approvals and overdue returns.
    return ctx.conn.execute(
        """WITH sites AS (
            SELECT org_id,id AS site_id,enabled FROM workplaces
            WHERE org_id=%(org)s AND deleted_at IS NULL
              AND (%(site)s::uuid IS NULL OR id=%(site)s)
        )
        SELECT
          (SELECT count(*) FROM applications a JOIN sites USING (org_id,site_id)
           WHERE a.kind=ANY(%(kinds)s) AND (
             (a.event_id IS NULL AND a.state='pending'
               AND coalesce(a.deadline,a.pickup_until,a.ends)>%(now)s)
             OR (a.event_id IS NULL AND a.state='in_use'
               AND a.ends+coalesce((a.conditions->>'overdue_grace')::int,0)*60<=%(now)s)
             OR (a.event_id IS NOT NULL AND a.state='approved' AND a.promoted_at IS NOT NULL
               AND a.promotion_seen_at IS NULL AND a.promotion_checked_at IS NULL AND a.ends>%(now)s)
           )) AS applications,
          (SELECT count(*) FROM club_applications a JOIN sites s USING (org_id,site_id)
           WHERE %(clubs)s AND s.enabled AND a.state='pending') AS clubs,
          (SELECT count(*) FROM web_members m JOIN sites s USING (org_id,site_id)
           WHERE %(members)s AND s.enabled AND (
             (m.user_id IS NULL AND m.requested_at+m.pending_days*86400>%(now)s)
             OR EXISTS (SELECT 1 FROM center_pending p
               WHERE (p.org_id,p.site_id,p.account_id)=(m.org_id,m.site_id,m.id)
                 AND p.expires_at>%(now)s)
           )) AS people,
          (SELECT count(*) FROM help_calls c JOIN sites USING (org_id,site_id)
           WHERE %(kiosk)s AND c.completed_at IS NULL) AS devices""",
        dict(
            org=ctx.org,
            site=site,
            now=epoch(),
            kinds=ctx.contract.kinds,
            clubs=ctx.contract.has("clubs"),
            members=ctx.role == "owner" and ctx.contract.has("member", "people"),
            kiosk=ctx.contract.has("kiosk"),
        ),
    ).fetchone()


@router.get("/v1/platform/menu-counts")
def platform_counts(ctx: Operator = Depends(operator)) -> dict[str, int]:
    # Use the same two queues as the operator overview, without loading
    # inquiry details, device records or organization workspaces.
    return ctx.conn.execute(
        """SELECT
          (SELECT count(*) FROM control.inquiries
           WHERE status='new' AND expires_at>now()) AS inquiries,
          (SELECT count(*) FROM control.face_devices WHERE status='pending') AS approvals"""
    ).fetchone()
