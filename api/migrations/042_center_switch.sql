SET LOCAL search_path TO fp,pg_catalog;

-- Never let an ordinary change of package silently bypass the consent,
-- withdrawal or facility rules. The operator can only check readiness.
CREATE FUNCTION control.can_change_center() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
    SELECT fp.tenant() IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM fp.web_members WHERE org_id=fp.tenant())
       AND NOT EXISTS (SELECT 1 FROM fp.applications WHERE org_id=fp.tenant() AND kind='room')
       AND NOT EXISTS (SELECT 1 FROM fp.resources WHERE org_id=fp.tenant() AND kind='room')
$$;
REVOKE ALL ON FUNCTION control.can_change_center() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION control.can_change_center() TO facepass_control;
