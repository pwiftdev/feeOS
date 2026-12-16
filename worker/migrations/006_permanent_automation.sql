-- Permanent automation. Once the creator signs the Pump lock, 100% of creator fees go to
-- project_wallet forever. Every rule below exists so those fees can never get stuck.
CREATE TABLE feeos_automations (
    mint text PRIMARY KEY,
    owner_wallet text NOT NULL,
    project_wallet text NOT NULL UNIQUE,
    encrypted_key text NOT NULL,
    -- Version of the master key scheme used for encrypted_key (see src/automation/wallet.ts).
    key_version smallint NOT NULL DEFAULT 1 CHECK (key_version > 0),
    flow_version integer NOT NULL CHECK (flow_version > 0),
    trial_run uuid NOT NULL REFERENCES feeos_runs (id),
    legs jsonb NOT NULL CHECK (jsonb_typeof(legs) = 'array'),
    minimum_claim_lamports bigint NOT NULL CHECK (minimum_claim_lamports > 0),
    maximum_payout_lamports bigint NOT NULL CHECK (maximum_payout_lamports >= minimum_claim_lamports),
    fee_reserve_lamports bigint NOT NULL CHECK (fee_reserve_lamports > 0),
    -- SOL kept for network fees. Anything above credit + carry + gas target is paid through the split.
    gas_target_lamports bigint NOT NULL DEFAULT 50000000 CHECK (gas_target_lamports >= fee_reserve_lamports),
    state text NOT NULL DEFAULT 'setup' CHECK (state IN ('setup', 'active', 'blocked', 'cancelled')),
    -- Pump fee receipts at or after this slot (the provisioning slot) are credited, including
    -- distributions that landed before activation.
    scan_floor_slot bigint NOT NULL CHECK (scan_floor_slot > 0),
    verified_slot bigint,
    activated_at timestamptz,
    -- Verified fee SOL held in project_wallet that has not been allocated to the legs yet.
    credit_lamports bigint NOT NULL DEFAULT 0 CHECK (credit_lamports >= 0),
    -- Allocated but unpaid lamports per leg address (for recipients that cannot receive
    -- sub-rent amounts yet). Still owed and still held in project_wallet.
    leg_carry jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(leg_carry) = 'object'),
    paused boolean NOT NULL DEFAULT false,
    consecutive_failures integer NOT NULL DEFAULT 0 CHECK (consecutive_failures >= 0),
    consecutive_errors integer NOT NULL DEFAULT 0 CHECK (consecutive_errors >= 0),
    gas_lamports bigint,
    gas_checked_at timestamptz,
    low_gas boolean NOT NULL DEFAULT false,
    last_payout_at timestamptz,
    cancelled_at timestamptz,
    cancelled_slot bigint,
    refunded_at timestamptz,
    note text,
    next_check timestamptz NOT NULL DEFAULT statement_timestamp(),
    lease uuid,
    lease_until timestamptz,
    -- Incremental receipt scan: scanned_signature is the newest signature whose whole history
    -- window has been queued. scan_head/scan_before track an unfinished window.
    scanned_signature text,
    scan_head text,
    scan_before text,
    CHECK (project_wallet NOT IN (mint, owner_wallet)),
    CHECK ((lease IS NULL) = (lease_until IS NULL)),
    CHECK ((state IN ('setup', 'cancelled')) = (activated_at IS NULL)),
    CHECK ((activated_at IS NULL) = (verified_slot IS NULL)),
    CHECK ((state = 'cancelled') = (cancelled_at IS NOT NULL)),
    CHECK ((cancelled_at IS NULL) = (cancelled_slot IS NULL)),
    CHECK (refunded_at IS NULL OR state = 'cancelled'),
    CHECK ((scan_head IS NULL) = (scan_before IS NULL))
);

CREATE INDEX feeos_automations_work ON feeos_automations (next_check, mint)
WHERE state = 'active' OR (state = 'cancelled' AND refunded_at IS NULL);

-- The deployment is immutable after setup. Only accounting and operational columns may change.
CREATE FUNCTION feeos_automation_lock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.state = 'cancelled' AND OLD.refunded_at IS NOT NULL THEN
            RETURN OLD;
        END IF;
        RAISE EXCEPTION 'automation_locked: % cannot be deleted in state %', OLD.mint, OLD.state
            USING ERRCODE = '55000';
    END IF;
    IF OLD.state <> 'setup' AND (
        NEW.mint IS DISTINCT FROM OLD.mint OR
        NEW.owner_wallet IS DISTINCT FROM OLD.owner_wallet OR
        NEW.project_wallet IS DISTINCT FROM OLD.project_wallet OR
        NEW.encrypted_key IS DISTINCT FROM OLD.encrypted_key OR
        NEW.key_version IS DISTINCT FROM OLD.key_version OR
        NEW.flow_version IS DISTINCT FROM OLD.flow_version OR
        NEW.trial_run IS DISTINCT FROM OLD.trial_run OR
        NEW.legs IS DISTINCT FROM OLD.legs OR
        NEW.minimum_claim_lamports IS DISTINCT FROM OLD.minimum_claim_lamports OR
        NEW.scan_floor_slot IS DISTINCT FROM OLD.scan_floor_slot OR
        NEW.verified_slot IS DISTINCT FROM OLD.verified_slot OR
        NEW.activated_at IS DISTINCT FROM OLD.activated_at
    ) THEN
        RAISE EXCEPTION 'automation_locked: % deployment columns are immutable', OLD.mint
            USING ERRCODE = '55000';
    END IF;
    IF OLD.state <> NEW.state AND NOT (
        (OLD.state = 'setup' AND NEW.state IN ('active', 'cancelled')) OR
        (OLD.state = 'active' AND NEW.state = 'blocked') OR
        (OLD.state = 'blocked' AND NEW.state = 'active')
    ) THEN
        RAISE EXCEPTION 'automation_locked: % cannot move from % to %', OLD.mint, OLD.state, NEW.state
            USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER feeos_automation_lock BEFORE UPDATE OR DELETE ON feeos_automations
FOR EACH ROW EXECUTE FUNCTION feeos_automation_lock();

CREATE TABLE feeos_automation_attempts (
    signature text PRIMARY KEY,
    mint text NOT NULL REFERENCES feeos_automations (mint),
    wire text NOT NULL,
    last_valid_block_height bigint NOT NULL CHECK (last_valid_block_height > 0),
    operation jsonb NOT NULL CHECK (operation->>'phase' IN ('claim', 'payout', 'refund')),
    state text NOT NULL DEFAULT 'pending'
      CHECK (state IN ('pending', 'finalized', 'failed', 'expired')),
    effect_lamports bigint,
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    settled_at timestamptz,
    CHECK ((state = 'pending') = (settled_at IS NULL)),
    CHECK ((state = 'finalized') = (effect_lamports IS NOT NULL))
);

CREATE UNIQUE INDEX feeos_automation_pending ON feeos_automation_attempts (mint)
WHERE state = 'pending';

CREATE TABLE feeos_automation_workers (
    key_fingerprint text PRIMARY KEY,
    ready_at timestamptz NOT NULL
);

CREATE TABLE feeos_automation_setup_messages (
    mint text NOT NULL REFERENCES feeos_automations (mint),
    step text NOT NULL CHECK (step IN ('create', 'lock')),
    message text NOT NULL,
    last_valid_block_height bigint NOT NULL CHECK (last_valid_block_height > 0),
    PRIMARY KEY (mint, step)
);

ALTER TABLE feeos_runs ADD COLUMN trial_simulated boolean NOT NULL DEFAULT false;

-- Credits that did not come from a journaled worker claim: Pump distributions triggered by
-- anyone (kind 'pump') and surplus SOL above the gas target (kind 'sweep').
CREATE TABLE feeos_automation_external_credits (
    signature text PRIMARY KEY,
    mint text NOT NULL REFERENCES feeos_automations (mint),
    kind text NOT NULL DEFAULT 'pump' CHECK (kind IN ('pump', 'sweep')),
    amount_lamports bigint NOT NULL CHECK (amount_lamports > 0),
    recorded_at timestamptz NOT NULL DEFAULT statement_timestamp()
);

-- Signatures discovered by the scan and not yet inspected. Processed oldest first, in bounded batches.
CREATE TABLE feeos_automation_scan_queue (
    signature text PRIMARY KEY,
    mint text NOT NULL REFERENCES feeos_automations (mint),
    slot bigint NOT NULL CHECK (slot >= 0),
    tries integer NOT NULL DEFAULT 0 CHECK (tries >= 0),
    next_try timestamptz NOT NULL DEFAULT statement_timestamp()
);

CREATE INDEX feeos_automation_scan_order ON feeos_automation_scan_queue (mint, slot, signature);

-- Global kill switch. Workers send only if the environment AND this row allow it.
CREATE TABLE feeos_automation_control (
    id boolean PRIMARY KEY DEFAULT true CHECK (id),
    sending_enabled boolean NOT NULL DEFAULT true,
    reason text,
    updated_at timestamptz NOT NULL DEFAULT statement_timestamp()
);

INSERT INTO feeos_automation_control (id) VALUES (true);

CREATE TABLE feeos_automation_audit (
    id bigserial PRIMARY KEY,
    mint text,
    actor text NOT NULL,
    action text NOT NULL,
    detail jsonb NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT statement_timestamp()
);

CREATE TABLE feeos_automation_archive (
    mint text NOT NULL,
    archived_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    snapshot jsonb NOT NULL,
    PRIMARY KEY (mint, archived_at)
);
