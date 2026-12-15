CREATE TABLE feeos_revenue_wallets (
    mint text PRIMARY KEY REFERENCES feeos_projects (mint),
    revenue_wallet text NOT NULL UNIQUE CHECK (revenue_wallet ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$' AND revenue_wallet <> mint),
    recovery_proof text NOT NULL CHECK (recovery_proof ~ '^[1-9A-HJ-NP-Za-km-z]{64,88}$'),
    registered_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    UNIQUE (mint, revenue_wallet)
);

CREATE TABLE feeos_project_activations (
    mint text PRIMARY KEY REFERENCES feeos_projects (mint),
    revenue_wallet text NOT NULL,
    draft_version integer NOT NULL CHECK (draft_version > 0),
    compiled_plan jsonb NOT NULL CHECK (jsonb_typeof(compiled_plan) = 'object'),
    compiled_hash text NOT NULL CHECK (compiled_hash ~ '^[0-9a-f]{64}$'),
    verified_slot bigint NOT NULL CHECK (verified_slot BETWEEN 0 AND 9007199254740991),
    activated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    FOREIGN KEY (mint, revenue_wallet) REFERENCES feeos_revenue_wallets (mint, revenue_wallet)
);
