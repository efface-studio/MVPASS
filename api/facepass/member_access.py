"""Shared member eligibility for web sessions, passes and native terminals."""

ACTIVE = """
    JOIN organizations o ON o.id=m.org_id
    JOIN users u ON (u.org_id,u.id)=(m.org_id,m.user_id)
    JOIN workplaces w ON (w.org_id,w.id)=(m.org_id,m.site_id)
    JOIN access_permissions p ON (p.org_id,p.site_id,p.user_id)=(m.org_id,m.site_id,m.user_id)
    WHERE o.enabled AND u.enabled AND w.enabled AND w.deleted_at IS NULL AND p.enabled
    AND p.starts<=%(now)s AND p.ends>%(now)s AND m.org_id=%(org)s
"""
