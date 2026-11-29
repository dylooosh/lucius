CREATE TABLE liability_snapshots (
 owner_id text NOT NULL,
 item_id text NOT NULL,
 account_id text NOT NULL,
 observed_at timestamptz NOT NULL,
 data jsonb NOT NULL,
 PRIMARY KEY(owner_id,item_id,account_id,observed_at),
 FOREIGN KEY(owner_id,item_id) REFERENCES plaid_items(owner_id,id),
 FOREIGN KEY(owner_id,account_id) REFERENCES accounts(owner_id,id)
);
