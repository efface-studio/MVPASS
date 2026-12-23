SET LOCAL search_path TO fp, pg_catalog;

-- Existing organizations keep their explicit contracts. Adding clubs is an operator decision.
CREATE TABLE clubs (
    org_id uuid NOT NULL, site_id uuid NOT NULL, id uuid NOT NULL,
    name text NOT NULL, field text NOT NULL, summary text NOT NULL,
    description text NOT NULL, meeting_info text NOT NULL, target text NOT NULL,
    active boolean NOT NULL, recruiting boolean NOT NULL,
    sort_order integer NOT NULL, revision integer NOT NULL DEFAULT 1,
    PRIMARY KEY (org_id,site_id,id), UNIQUE (org_id,site_id,name),
    FOREIGN KEY (org_id,site_id) REFERENCES workplaces,
    CHECK (active OR NOT recruiting)
);
CREATE TABLE club_applications (
    org_id uuid NOT NULL, site_id uuid NOT NULL, club_id uuid NOT NULL,
    id uuid NOT NULL, user_id uuid NOT NULL, motivation text NOT NULL,
    state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','approved','rejected','cancelled')),
    reason text NOT NULL DEFAULT '', submitted_at bigint NOT NULL, decided_at bigint,
    PRIMARY KEY (org_id,site_id,club_id,id),
    FOREIGN KEY (org_id,site_id,club_id) REFERENCES clubs,
    FOREIGN KEY (org_id,site_id,user_id) REFERENCES access_permissions ON DELETE CASCADE,
    CHECK (char_length(motivation) BETWEEN 10 AND 500),
    CHECK ((state='pending') = (decided_at IS NULL))
);
CREATE UNIQUE INDEX one_pending_club_request ON club_applications(org_id,site_id,club_id,user_id)
    WHERE state='pending';
CREATE INDEX club_application_history ON club_applications(org_id,site_id,club_id,user_id,submitted_at DESC);

CREATE TABLE club_members (
    org_id uuid NOT NULL, site_id uuid NOT NULL, club_id uuid NOT NULL,
    user_id uuid NOT NULL, role text NOT NULL CHECK (role IN ('leader','member')), joined_at bigint NOT NULL,
    PRIMARY KEY (org_id,site_id,club_id,user_id),
    FOREIGN KEY (org_id,site_id,club_id) REFERENCES clubs,
    FOREIGN KEY (org_id,site_id,user_id) REFERENCES access_permissions ON DELETE CASCADE
);
-- Staff may supervise a club without appearing in the participant roster.
CREATE TABLE club_managers (
    org_id uuid NOT NULL, site_id uuid NOT NULL, club_id uuid NOT NULL,
    user_id uuid NOT NULL, assigned_at bigint NOT NULL,
    PRIMARY KEY (org_id,site_id,club_id,user_id),
    FOREIGN KEY (org_id,site_id,club_id) REFERENCES clubs,
    FOREIGN KEY (org_id,site_id,user_id) REFERENCES access_permissions ON DELETE CASCADE
);
CREATE TABLE club_posts (
    org_id uuid NOT NULL, site_id uuid NOT NULL, club_id uuid NOT NULL, id uuid NOT NULL,
    kind text NOT NULL CHECK (kind IN ('notice','schedule','activity')),
    title text NOT NULL, body text NOT NULL, published_at bigint NOT NULL,
    revision integer NOT NULL DEFAULT 1,
    PRIMARY KEY (org_id,site_id,club_id,id),
    FOREIGN KEY (org_id,site_id,club_id) REFERENCES clubs
);
CREATE INDEX club_post_history ON club_posts(org_id,site_id,club_id,published_at DESC);

CREATE TABLE club_sessions (
    org_id uuid NOT NULL, site_id uuid NOT NULL, club_id uuid NOT NULL, id uuid NOT NULL,
    day date NOT NULL, title text NOT NULL, code_digest bytea, closes_at bigint,
    revision integer NOT NULL DEFAULT 1,
    PRIMARY KEY (org_id,site_id,club_id,id),
    UNIQUE (org_id,site_id,club_id,day,title),
    FOREIGN KEY (org_id,site_id,club_id) REFERENCES clubs,
    CHECK ((code_digest IS NULL) = (closes_at IS NULL))
);
CREATE UNIQUE INDEX club_active_code ON club_sessions(org_id,site_id,code_digest) WHERE code_digest IS NOT NULL;
-- Freeze the roster when a session is created. Later enrollments do not change older rolls.
CREATE TABLE club_attendance (
    org_id uuid NOT NULL, site_id uuid NOT NULL, club_id uuid NOT NULL, session_id uuid NOT NULL,
    user_id uuid NOT NULL, status text CHECK (status IN ('present','late','absent','excused')),
    method text CHECK (method IN ('self','manager')), checked_at bigint, note text NOT NULL DEFAULT '',
    PRIMARY KEY (org_id,site_id,club_id,session_id,user_id),
    FOREIGN KEY (org_id,site_id,club_id,session_id) REFERENCES club_sessions ON DELETE CASCADE,
    FOREIGN KEY (org_id,site_id,user_id) REFERENCES access_permissions ON DELETE CASCADE,
    CHECK ((status IS NULL) = (checked_at IS NULL) AND (status IS NULL) = (method IS NULL))
);
CREATE TABLE club_check_limits (
    org_id uuid NOT NULL, site_id uuid NOT NULL, user_id uuid NOT NULL,
    failures integer NOT NULL DEFAULT 0, reset_at bigint NOT NULL,
    PRIMARY KEY (org_id,site_id,user_id),
    FOREIGN KEY (org_id,site_id,user_id) REFERENCES access_permissions ON DELETE CASCADE
);

DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['clubs','club_applications','club_members','club_managers','club_posts',
                             'club_sessions','club_attendance','club_check_limits'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
        EXECUTE format('CREATE POLICY tenant_only ON %I USING (org_id=fp.tenant()) WITH CHECK (org_id=fp.tenant())',t);
        EXECUTE format('CREATE POLICY site_only ON %I AS RESTRICTIVE USING (fp.site() IS NULL OR site_id=fp.site())',t);
        EXECUTE format('GRANT SELECT, INSERT ON %I TO facepass_app',t);
    END LOOP;
END $$;
GRANT UPDATE(name,field,summary,description,meeting_info,target,active,recruiting,sort_order,revision) ON clubs TO facepass_app;
GRANT UPDATE(state,reason,decided_at) ON club_applications TO facepass_app;
GRANT UPDATE(role),DELETE ON club_members TO facepass_app;
GRANT DELETE ON club_managers TO facepass_app;
GRANT UPDATE(kind,title,body,revision),DELETE ON club_posts TO facepass_app;
GRANT UPDATE(code_digest,closes_at,revision),DELETE ON club_sessions TO facepass_app;
GRANT UPDATE(status,method,checked_at,note) ON club_attendance TO facepass_app;
GRANT UPDATE(failures,reset_at),DELETE ON club_check_limits TO facepass_app;
