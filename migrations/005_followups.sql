CREATE TABLE IF NOT EXISTS followups(
 owner_id text REFERENCES owners(id), id text, question_id text, wording text NOT NULL,
 attention jsonb, due_day date NOT NULL, stage text NOT NULL CHECK(stage IN ('initial','waiting','queued','sent','called','closed')),
 batch text, PRIMARY KEY(owner_id,id),
 FOREIGN KEY(owner_id,question_id) REFERENCES questions(owner_id,id));
CREATE TABLE IF NOT EXISTS followup_cursor(owner_id text PRIMARY KEY REFERENCES owners(id), through_at timestamptz NOT NULL DEFAULT now(), retry_after timestamptz);
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='lucius') THEN
  GRANT SELECT,INSERT,UPDATE ON followups,followup_cursor TO lucius;
 END IF;
END $$;
INSERT INTO followup_cursor(owner_id) SELECT id FROM owners ON CONFLICT DO NOTHING;
