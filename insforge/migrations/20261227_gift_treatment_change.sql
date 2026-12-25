-- APPLIED to the live database on 2026-12-25 (the VPS, as `postgres`, at the owner's go-ahead), and verified: the grants below, RLS on, not a definer.
--
-- A gift card given for one treatment and used for another (owner's decision
-- of 2026-12-25, Terms 3.6): what the card is worth pays for any other
-- treatment, and the difference is paid at the centre when the new one costs
-- more. Nothing is given back when it costs less.
--
--   gift_card_changes      one row per change: from what, to what, the
--                          difference owed then (0 when none) and how it was
--                          paid. The card's own `price_cents`,
--                          `amount_paid_cents` and `paid_method` stay those of
--                          its sale, so the ledger counts each payment once, on
--                          its own day. No name, address or code in it.
--   change_gift_treatment  the only writer: in one transaction it locks the
--                          card, judges it, adds the row and moves the card.
--
-- What a card is worth = its `price_cents` plus every `extra_cents` it has.
--
-- ADDITIVE: the code reads a missing table as "no changes", so it can be
-- deployed before or after this file. Safe to run twice.
--
-- Verify afterwards:
--
--   SELECT r.rolname,
--          has_table_privilege(r.rolname, 'public.gift_card_changes', 'SELECT') AS can_select,
--          has_table_privilege(r.rolname, 'public.gift_card_changes', 'DELETE') AS can_delete,
--          has_function_privilege(r.rolname, 'public.change_gift_treatment(uuid,uuid,uuid,text,text,integer,integer,integer,text,uuid)', 'EXECUTE') AS can_run
--   FROM (VALUES ('anon'), ('authenticated'), ('service_role')) AS r(rolname);
--   -- expected: anon and authenticated all false; service_role true, false, true
--
-- Tested on a Postgres in memory by app/lib/gifts/change-migration.test.ts.

BEGIN;

CREATE TABLE IF NOT EXISTS public.gift_card_changes (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  gift_card_id  uuid NOT NULL REFERENCES public.gift_cards(id) ON DELETE CASCADE,
  from_name     text NOT NULL,
  to_name       text NOT NULL,
  extra_cents   integer NOT NULL CHECK (extra_cents >= 0),
  paid_method   text CHECK (paid_method IN ('cash', 'card', 'transfer', 'other', 'free')),
  created_by    uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT gift_card_changes_extra_has_its_method
    CHECK ((extra_cents = 0) = (paid_method IS NULL))
);

CREATE INDEX IF NOT EXISTS gift_card_changes_card_idx
  ON public.gift_card_changes (gift_card_id, created_at);

ALTER TABLE public.gift_card_changes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.gift_card_changes FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.gift_card_changes TO service_role;

-- 'ok', or why not: 'not_found'; 'not_editable' (redeemed, cancelled, never
-- paid); 'expired'; 'changed' (the card, or the difference, is not the one the
-- caller saw: also what a second press gets); 'no_method' (a difference with
-- nobody saying how it was paid).
CREATE OR REPLACE FUNCTION public.change_gift_treatment(
  p_id uuid, p_from_tier uuid, p_tier uuid, p_service text, p_name text,
  p_minutes integer, p_price_cents integer, p_extra_cents integer,
  p_method text, p_by uuid
)
RETURNS text
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_card gift_cards%ROWTYPE;
  v_extra integer;
BEGIN
  SELECT * INTO v_card FROM gift_cards WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;
  IF v_card.status NOT IN ('paid', 'delivered') THEN
    RETURN 'not_editable';
  END IF;
  IF v_card.expires_at < (now() AT TIME ZONE 'Atlantic/Canary')::date THEN
    RETURN 'expired';
  END IF;
  IF v_card.tier_id IS DISTINCT FROM p_from_tier OR p_tier = p_from_tier THEN
    RETURN 'changed';
  END IF;

  SELECT GREATEST(0, p_price_cents - v_card.price_cents - COALESCE(SUM(extra_cents), 0))
    INTO v_extra
    FROM gift_card_changes WHERE gift_card_id = p_id;
  IF v_extra IS DISTINCT FROM p_extra_cents THEN
    RETURN 'changed';
  END IF;
  IF v_extra > 0 AND p_method IS NULL THEN
    RETURN 'no_method';
  END IF;

  INSERT INTO gift_card_changes
    (gift_card_id, from_name, to_name, extra_cents, paid_method, created_by)
  VALUES
    (p_id, v_card.treatment_name, p_name, v_extra,
     CASE WHEN v_extra > 0 THEN p_method END, p_by);

  UPDATE gift_cards
     SET tier_id = p_tier,
         service_id = p_service,
         treatment_name = p_name,
         treatment_minutes = p_minutes,
         updated_at = now()
   WHERE id = p_id;

  RETURN 'ok';
END
$$;

REVOKE ALL ON FUNCTION public.change_gift_treatment(uuid, uuid, uuid, text, text, integer, integer, integer, text, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.change_gift_treatment(uuid, uuid, uuid, text, text, integer, integer, integer, text, uuid)
  TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ROLLBACK (the code first, or it answers `failed` on this one button):
--
--   DROP FUNCTION IF EXISTS public.change_gift_treatment(uuid, uuid, uuid, text, text, integer, integer, integer, text, uuid);
--   DROP TABLE IF EXISTS public.gift_card_changes;
--
-- The record of the differences collected is lost with the table: export it first.
