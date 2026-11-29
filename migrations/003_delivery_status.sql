CREATE TABLE delivery_events (
 owner_id text NOT NULL REFERENCES owners(id), event_key text NOT NULL,
 provider_id text NOT NULL, stage text NOT NULL CHECK(stage IN ('sent','delivered','read','failed')),
 event_at timestamptz NOT NULL, PRIMARY KEY(owner_id,event_key)
);
CREATE TABLE message_delivery (
 owner_id text NOT NULL REFERENCES owners(id), provider_id text NOT NULL,
 stage text NOT NULL CHECK(stage IN ('sent','delivered','read','failed')),
 sent_at timestamptz, delivered_at timestamptz, read_at timestamptz, failed_at timestamptz,
 PRIMARY KEY(owner_id,provider_id)
);
