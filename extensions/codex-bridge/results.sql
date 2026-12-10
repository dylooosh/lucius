BEGIN;
SET ROLE lucius_owner;
CREATE TABLE IF NOT EXISTS codex_bridge.results(command_id text PRIMARY KEY REFERENCES codex_bridge.commands(id),event_id text NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
REVOKE ALL ON codex_bridge.results FROM PUBLIC;
RESET ROLE;
COMMIT;
