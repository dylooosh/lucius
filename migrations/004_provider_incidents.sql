CREATE TABLE provider_incidents (
 owner_id text NOT NULL REFERENCES owners(id), provider text NOT NULL,
 first_failed_at timestamptz, last_failed_at timestamptz, last_success_at timestamptz,
 failure_count integer NOT NULL DEFAULT 0 CHECK(failure_count>=0),
 error_class text, notice_key text,
 PRIMARY KEY(owner_id,provider)
);
