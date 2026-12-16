-- Permanent automation executes every leg of a flow. Action legs (buyback and burn, USDC,
-- liquidity, holder rewards) are spent from per-leg buckets in leg_carry by their own
-- transaction, recorded with phase 'leg'.
DO $$
DECLARE
    name text;
BEGIN
    SELECT conname INTO name FROM pg_constraint
    WHERE conrelid = 'feeos_automation_attempts'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%phase%';
    IF name IS NOT NULL THEN
        EXECUTE format('ALTER TABLE feeos_automation_attempts DROP CONSTRAINT %I', name);
    END IF;
END $$;

ALTER TABLE feeos_automation_attempts
    ADD CONSTRAINT feeos_automation_attempts_phase_check
    CHECK (operation->>'phase' IN ('claim', 'payout', 'leg', 'refund'));
