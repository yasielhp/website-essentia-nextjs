-- APPLIED to the live database on 2026-12-25 (the VPS, as `postgres`, at the
-- owner's request), before the code that uses it was deployed.
--
-- Gift cards redeemed on the website (owner's request, 2026-12-25): the payment
-- step of the booking form asks for a gift card's code, and a good one pays for
-- the session, so the booking is confirmed without going to the bank.
--
-- WHAT IT ADDS:
--
--   bookings.payment_mode   one more word, `gift`: the session was paid for
--                           when the card was bought. Like `bonus`, it takes
--                           no money of its own and nothing is owed on it. No
--                           existing row changes.
--
--   redeem_gift_card(p_code, p_booking_id)
--                           takes the card and confirms the booking in ONE
--                           transaction: a card is never spent on a booking
--                           that stayed unpaid, nor a booking confirmed with a
--                           card somebody else took. It answers a word:
--
--     ok               the card is redeemed and the booking confirmed
--     already          THIS card had already paid THIS booking (she pressed
--                      twice, or the first answer was lost): nothing written
--     not_found        no card has that code, or it is not one that can be used
--                      (unpaid, cancelled, failed)
--     used             it was redeemed for something else
--     expired          its last day (Canary, inclusive) has passed
--     wrong_treatment  it is for another session type
--     not_open         the booking is not waiting for its payment
--
--                           A coupon the booking carried is taken off with its
--                           use: a session paid with a card accepts none
--                           (Terms, 3.6), and the use would stay spent on
--                           nothing.
--
-- LOCKS: the booking first, then the card. `reserve_coupon` takes the coupon
-- and then the booking, and neither takes what the other holds second.
--
-- SECURITY: a plain function (not a definer) and EXECUTE for the service key
-- alone. The browser reaches it only through the server action, which asks for
-- the browser's claim on the booking and brakes the attempts.
--
-- ORDER: apply this FIRST, then deploy. As `postgres` through the SSH tunnel
-- to the VPS, in one transaction:
--   psql "$TARGET_DATABASE_URL" -v ON_ERROR_STOP=1 -f insforge/migrations/20261225_gift_redeem_online.sql
-- Then change the first line of this file to say when it was applied (and the
-- line its test pins).
--
-- WITHOUT IT (the code deployed before it): the form checks a code and then
-- cannot use it; the booking stays unpaid and nothing is charged.
--
-- Can be run again: the constraint is replaced and the function redefined.
--
-- Verify afterwards:
--
--   SELECT pg_get_constraintdef(oid) FROM pg_constraint
--   WHERE conrelid = 'public.bookings'::regclass
--     AND conname = 'bookings_payment_mode_check';
--   -- expected: deposit, full, bonus, gift, none
--
--   SELECT r.rolname, has_function_privilege(r.rolname,
--            'public.redeem_gift_card(text, uuid)', 'EXECUTE') AS can_run
--   FROM (VALUES ('anon'), ('authenticated'), ('service_role')) AS r(rolname)
--   ORDER BY 1;
--   -- expected: false, false, true
--
-- Tested on a local Postgres in memory (PGlite) by
-- app/lib/gifts/redeem-migration.test.ts.

BEGIN;

ALTER TABLE public.bookings DROP CONSTRAINT IF EXISTS bookings_payment_mode_check;
ALTER TABLE public.bookings ADD CONSTRAINT bookings_payment_mode_check
  CHECK (payment_mode IS NULL OR payment_mode IN ('deposit', 'full', 'bonus', 'gift', 'none'));

CREATE OR REPLACE FUNCTION public.redeem_gift_card(p_code text, p_booking_id uuid)
RETURNS text
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_booking bookings%ROWTYPE;
  v_card gift_cards%ROWTYPE;
BEGIN
  SELECT * INTO v_booking FROM bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'not_open';
  END IF;

  SELECT * INTO v_card FROM gift_cards WHERE code = p_code FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;

  IF v_card.status = 'redeemed' THEN
    IF v_card.redeemed_booking_id = p_booking_id
       AND v_booking.payment_mode = 'gift'
       AND v_booking.status <> 'cancelled' THEN
      RETURN 'already';
    END IF;
    RETURN 'used';
  END IF;
  IF v_card.status NOT IN ('paid', 'delivered') THEN
    RETURN 'not_found';
  END IF;
  IF v_card.expires_at < (now() AT TIME ZONE 'Atlantic/Canary')::date THEN
    RETURN 'expired';
  END IF;

  IF v_booking.status IS DISTINCT FROM 'pending'
     OR COALESCE(v_booking.payment_status NOT IN ('pending', 'failed'), true)
     OR COALESCE(v_booking.amount_paid_eur, 0) > 0 THEN
    RETURN 'not_open';
  END IF;
  IF v_card.tier_id IS DISTINCT FROM v_booking.tier_id THEN
    RETURN 'wrong_treatment';
  END IF;

  UPDATE gift_cards
     SET status = 'redeemed',
         redeemed_at = now(),
         redeemed_booking_id = p_booking_id,
         updated_at = now()
   WHERE id = v_card.id;

  UPDATE bookings
     SET status = 'confirmed',
         payment_status = 'paid',
         payment_mode = 'gift',
         amount_paid_eur = 0,
         coupon_id = NULL
   WHERE id = p_booking_id;

  DELETE FROM coupon_redemptions WHERE booking_id = p_booking_id;

  RETURN 'ok';
END
$$;

REVOKE ALL ON FUNCTION public.redeem_gift_card(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.redeem_gift_card(text, uuid) TO service_role;

COMMIT;

-- ROLLBACK (the code that calls it gone first; the UPDATE rewrites how every
-- booking paid with a card says it was paid):
--
--   DROP FUNCTION IF EXISTS public.redeem_gift_card(text, uuid);
--   UPDATE public.bookings SET payment_mode = 'none' WHERE payment_mode = 'gift';
--   ALTER TABLE public.bookings DROP CONSTRAINT bookings_payment_mode_check;
--   ALTER TABLE public.bookings ADD CONSTRAINT bookings_payment_mode_check
--     CHECK (payment_mode IS NULL OR payment_mode IN ('deposit', 'full', 'bonus', 'none'));
