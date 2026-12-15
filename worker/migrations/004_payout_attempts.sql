CREATE TABLE feeos_payout_attempts (
    id uuid PRIMARY KEY,
    sequence bigint GENERATED ALWAYS AS IDENTITY,
    payout_id uuid NOT NULL REFERENCES feeos_payouts (id),
    status text NOT NULL DEFAULT 'prepared' CHECK (status IN ('prepared', 'signed', 'failed', 'expired')),
    unsigned_transaction_base64 text NOT NULL CHECK (length(unsigned_transaction_base64) BETWEEN 1 AND 1644),
    last_valid_block_height bigint NOT NULL CHECK (last_valid_block_height BETWEEN 1 AND 9007199254740991),
    min_context_slot bigint NOT NULL CHECK (min_context_slot BETWEEN 0 AND 9007199254740991),
    signed_transaction_base64 text CHECK (length(signed_transaction_base64) BETWEEN 1 AND 1644),
    signature text UNIQUE CHECK (signature ~ '^[1-9A-HJ-NP-Za-km-z]{64,88}$'),
    last_note text CHECK (length(last_note) <= 256),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    CHECK ((signature IS NULL) = (signed_transaction_base64 IS NULL)),
    CHECK ((status = 'prepared') = (signature IS NULL))
);

CREATE UNIQUE INDEX feeos_payout_attempt_one_open ON feeos_payout_attempts (payout_id)
    WHERE status IN ('prepared', 'signed');
CREATE INDEX feeos_payout_attempts_latest ON feeos_payout_attempts (payout_id, sequence DESC);
CREATE INDEX feeos_payout_attempts_signed_queue ON feeos_payout_attempts (sequence)
    WHERE status = 'signed';
