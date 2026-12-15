CREATE TABLE feeos_ledger_accounts (
    mint text PRIMARY KEY REFERENCES feeos_project_activations (mint),
    credited_base_units numeric(40,0) NOT NULL DEFAULT 0 CHECK (credited_base_units >= 0),
    reserved_base_units numeric(20,0) NOT NULL DEFAULT 0 CHECK (reserved_base_units BETWEEN 0 AND 18446744073709551615),
    settled_base_units numeric(40,0) NOT NULL DEFAULT 0 CHECK (settled_base_units >= 0),
    CHECK (credited_base_units >= reserved_base_units + settled_base_units)
);

CREATE TABLE feeos_fee_credits (
    mint text NOT NULL REFERENCES feeos_ledger_accounts (mint),
    signature text NOT NULL CHECK (signature ~ '^[1-9A-HJ-NP-Za-km-z]{64,88}$'),
    slot bigint NOT NULL CHECK (slot BETWEEN 0 AND 9007199254740991),
    amount_base_units numeric(20,0) NOT NULL CHECK (amount_base_units BETWEEN 1 AND 18446744073709551615),
    recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    PRIMARY KEY (mint, signature)
);

CREATE TABLE feeos_payouts (
    id uuid PRIMARY KEY,
    mint text NOT NULL REFERENCES feeos_ledger_accounts (mint),
    amount_base_units numeric(20,0) NOT NULL CHECK (amount_base_units BETWEEN 1 AND 18446744073709551615),
    minimum_base_units numeric(20,0) NOT NULL CHECK (minimum_base_units >= 1),
    maximum_base_units numeric(20,0) NOT NULL CHECK (maximum_base_units <= 18446744073709551615),
    revenue_wallet text NOT NULL,
    quote_mint text NOT NULL,
    quote_token_program text NOT NULL,
    quote_decimals smallint NOT NULL CHECK (quote_decimals BETWEEN 0 AND 255),
    draft_version integer NOT NULL CHECK (draft_version > 0),
    compiled_plan jsonb NOT NULL CHECK (jsonb_typeof(compiled_plan) = 'object'),
    compiled_hash text NOT NULL CHECK (compiled_hash ~ '^[0-9a-f]{64}$'),
    verified_slot bigint NOT NULL CHECK (verified_slot BETWEEN 0 AND 9007199254740991),
    reserved_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    settled_signature text UNIQUE CHECK (settled_signature ~ '^[1-9A-HJ-NP-Za-km-z]{64,88}$'),
    settled_slot bigint CHECK (settled_slot BETWEEN verified_slot AND 9007199254740991),
    settled_at timestamptz,
    CHECK (amount_base_units BETWEEN minimum_base_units AND maximum_base_units),
    CHECK ((settled_at IS NULL) = (settled_slot IS NULL) AND (settled_at IS NULL) = (settled_signature IS NULL))
);

CREATE UNIQUE INDEX feeos_payouts_one_unresolved ON feeos_payouts (mint) WHERE settled_at IS NULL;
