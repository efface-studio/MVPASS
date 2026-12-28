-- Public visitors have no tenant. Only the platform role can open this inbox.
CREATE TABLE control.inquiries (
    id uuid PRIMARY KEY,
    receipt text NOT NULL UNIQUE CHECK (receipt ~ '^MP-[0-9A-F]{12}$'),
    retry_digest bytea UNIQUE CHECK (octet_length(retry_digest)=32),
    details bytea,
    consent_version smallint NOT NULL CHECK (consent_version=1),
    status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','active','closed')),
    revision integer NOT NULL DEFAULT 1 CHECK (revision>0),
    updated_by uuid REFERENCES control.operators(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL DEFAULT now() + interval '90 days',
    CHECK ((details IS NULL) = (status='closed'))
);
CREATE INDEX inquiries_recent ON control.inquiries(created_at DESC,id DESC);
CREATE INDEX inquiries_status ON control.inquiries(status,created_at DESC,id DESC);
CREATE INDEX inquiries_expiry ON control.inquiries(expires_at);
REVOKE ALL ON control.inquiries FROM PUBLIC, facepass_app;
GRANT SELECT,INSERT,UPDATE(status,updated_by,updated_at,revision,details),DELETE
    ON control.inquiries TO facepass_control;

CREATE TABLE control.inquiry_access (
    inquiry_id uuid NOT NULL REFERENCES control.inquiries ON DELETE CASCADE,
    operator_id uuid NOT NULL REFERENCES control.operators,
    action text NOT NULL CHECK (action IN ('read','new','active','closed')),
    occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX inquiry_access_subject ON control.inquiry_access(inquiry_id);
REVOKE ALL ON control.inquiry_access FROM PUBLIC, facepass_app;
GRANT INSERT ON control.inquiry_access TO facepass_control;
