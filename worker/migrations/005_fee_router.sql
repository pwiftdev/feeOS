CREATE TABLE feeos_flows (
    wallet text PRIMARY KEY CHECK (wallet ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
    mint text NOT NULL CHECK (mint ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$' AND mint <> wallet),
    name text NOT NULL DEFAULT '' CHECK (char_length(name) <= 48),
    symbol text NOT NULL DEFAULT '' CHECK (char_length(symbol) <= 16),
    legs jsonb NOT NULL CHECK (jsonb_typeof(legs) = 'array'),
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT statement_timestamp()
);

CREATE UNIQUE INDEX feeos_flows_mint ON feeos_flows (mint);

CREATE TABLE feeos_runs (
    id uuid PRIMARY KEY,
    wallet text NOT NULL REFERENCES feeos_flows (wallet) ON DELETE CASCADE,
    mint text NOT NULL CHECK (mint ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
    flow_version integer NOT NULL,
    claim_lamports numeric(20, 0) NOT NULL CHECK (claim_lamports >= 0),
    allocations jsonb NOT NULL CHECK (jsonb_typeof(allocations) = 'array'),
    steps jsonb NOT NULL CHECK (jsonb_typeof(steps) = 'array'),
    status text NOT NULL DEFAULT 'prepared'
        CHECK (status IN ('prepared', 'running', 'completed', 'partial', 'failed', 'expired')),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT statement_timestamp()
);

CREATE INDEX feeos_runs_wallet ON feeos_runs (wallet, created_at DESC);
CREATE INDEX feeos_runs_mint ON feeos_runs (mint, created_at DESC);
