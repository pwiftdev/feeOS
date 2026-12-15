CREATE TABLE feeos_auth_challenges (
    id uuid PRIMARY KEY,
    wallet text NOT NULL CHECK (wallet ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
    nonce text NOT NULL UNIQUE CHECK (nonce ~ '^[0-9a-f]{32}$'),
    issued_at timestamptz NOT NULL,
    expires_at timestamptz NOT NULL CHECK (expires_at > issued_at),
    consumed_at timestamptz CHECK (consumed_at >= issued_at AND consumed_at < expires_at)
);

CREATE INDEX feeos_auth_challenges_expiry ON feeos_auth_challenges (expires_at);

CREATE TABLE feeos_auth_sessions (
    token_hash text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    wallet text NOT NULL CHECK (wallet ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
    created_at timestamptz NOT NULL,
    expires_at timestamptz NOT NULL CHECK (expires_at > created_at)
);

CREATE INDEX feeos_auth_sessions_expiry ON feeos_auth_sessions (expires_at);

CREATE TABLE feeos_projects (
    mint text PRIMARY KEY CHECK (mint ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
    owner_wallet text NOT NULL CHECK (owner_wallet ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
    quote_mint text NOT NULL CHECK (quote_mint ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$' AND quote_mint <> mint),
    quote_token_program text NOT NULL CHECK (quote_token_program IN ('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb')),
    quote_decimals smallint NOT NULL CHECK (quote_decimals BETWEEN 0 AND 255),
    observed_slot bigint NOT NULL CHECK (observed_slot BETWEEN 0 AND 9007199254740991),
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    reviewed_at timestamptz,
    CHECK ((status = 'pending') = (reviewed_at IS NULL))
);

CREATE INDEX feeos_projects_owner ON feeos_projects (owner_wallet, created_at DESC, mint);
CREATE INDEX feeos_projects_pending ON feeos_projects (created_at, mint) WHERE status = 'pending';

CREATE TABLE feeos_workflow_drafts (
    mint text PRIMARY KEY REFERENCES feeos_projects (mint) ON DELETE CASCADE,
    version integer NOT NULL CHECK (version > 0),
    graph jsonb NOT NULL CHECK (jsonb_typeof(graph) = 'object'),
    compiled_plan jsonb NOT NULL CHECK (jsonb_typeof(compiled_plan) = 'object'),
    compiled_hash text NOT NULL CHECK (compiled_hash ~ '^[0-9a-f]{64}$'),
    updated_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
