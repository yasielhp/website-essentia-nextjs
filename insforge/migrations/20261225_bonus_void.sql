-- NOT APPLIED YET.
--
-- Voiding a sold bonus (owner's request, 2026-12-25): it can no longer be used
-- and keeps its history. No money moves.
--
-- WHAT IT ADDS: three columns on contact_bonuses (voided_at, voided_by,
-- void_reason) and a trigger on bookings that refuses a NEW session drawn from
-- a voided bonus: a bonus put on a booking, or a cancelled or draft booking on
-- one brought back. Bookings already covered are left alone (they can be moved,
-- completed or cancelled). No existing row changes, and the code in production
-- today writes none of the columns.
--
-- WITHOUT IT (the code deployed before it): bonuses are read, sold, drawn,
-- changed and deleted as usual; only «Anular» is refused, with its own message.
--
-- ORDER: apply this FIRST, then deploy. As `postgres` through the SSH tunnel to
-- the VPS:
--   psql "$TARGET_DATABASE_URL" -v ON_ERROR_STOP=1 -f insforge/migrations/20261225_bonus_void.sql
--
-- Can be run again.
--
-- Tested on a local Postgres in memory (PGlite) by
-- app/lib/bonuses/bonus-void-migration.test.ts.

BEGIN;

ALTER TABLE public.contact_bonuses ADD COLUMN IF NOT EXISTS voided_at timestamptz;
ALTER TABLE public.contact_bonuses ADD COLUMN IF NOT EXISTS voided_by uuid
  REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE public.contact_bonuses ADD COLUMN IF NOT EXISTS void_reason text;

-- FOR SHARE makes a void in flight finish first (or wait for this booking), so
-- the two cannot pass each other.
CREATE OR REPLACE FUNCTION public.refuse_voided_bonus()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  voided timestamptz;
BEGIN
  IF NEW.bonus_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.bonus_id IS NOT DISTINCT FROM OLD.bonus_id
       AND NOT (
         COALESCE(OLD.status, '') IN ('cancelled', 'draft')
         AND COALESCE(NEW.status, '') NOT IN ('cancelled', 'draft')
       ) THEN
      RETURN NEW;
    END IF;
  END IF;
  SELECT voided_at INTO voided
    FROM public.contact_bonuses WHERE id = NEW.bonus_id FOR SHARE;
  IF voided IS NOT NULL THEN
    RAISE EXCEPTION 'bonus_voided' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.refuse_voided_bonus() FROM PUBLIC;

DROP TRIGGER IF EXISTS bookings_refuse_voided_bonus ON public.bookings;
CREATE TRIGGER bookings_refuse_voided_bonus
  BEFORE INSERT OR UPDATE OF bonus_id, status ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.refuse_voided_bonus();

COMMIT;

-- ROLLBACK (a voided bonus becomes usable again):
--
--   DROP TRIGGER IF EXISTS bookings_refuse_voided_bonus ON public.bookings;
--   DROP FUNCTION IF EXISTS public.refuse_voided_bonus();
--   ALTER TABLE public.contact_bonuses
--     DROP COLUMN voided_at, DROP COLUMN voided_by, DROP COLUMN void_reason;
