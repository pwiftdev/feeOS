CREATE TABLE feeos_airdrops (
    id uuid PRIMARY KEY,
    wallet text NOT NULL CHECK (wallet ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
    quote jsonb NOT NULL CHECK (jsonb_typeof(quote) = 'object'),
    status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'stopped')),
    -- One state object per quoted batch: open, prepared, signed or finalized.
    batches jsonb NOT NULL CHECK (jsonb_typeof(batches) = 'array'),
    receipts jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(receipts) = 'array'),
    version integer NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT statement_timestamp()
);

CREATE UNIQUE INDEX feeos_airdrops_active_wallet ON feeos_airdrops (wallet) WHERE status = 'active';
CREATE INDEX feeos_airdrops_wallet_created ON feeos_airdrops (wallet, created_at DESC);
