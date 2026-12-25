-- NOT APPLIED YET.
--
-- «Gratis» where the team charges (owner's request, 2026-12-25): a booking, a
-- bonus or a gift card given away. 0 € collected, nothing owed; the list price
-- stays on the row.
--
-- WHAT IT ADDS: the word `free` to three CHECK constraints. No column, no row
-- and no function changes, and the code in production today writes none of it.
--
--   bookings.payment_mode        deposit | full | bonus | gift | none | free
--   contact_bonuses.paid_method  cash | card | transfer | online | other | free
--   gift_cards.paid_method       cash | card | transfer | other | free
--
-- WITHOUT IT (the code deployed before it): choosing «Gratis» is refused by
-- the database and the screen says it could not be saved; every other way of
-- paying works as before.
--
-- ORDER: apply this FIRST, then deploy, after 20261225_gift_cards_desk.sql and
-- 20261225_gift_redeem_online.sql. As `postgres` through the SSH tunnel to the
-- VPS, in one transaction:
--   psql "$TARGET_DATABASE_URL" -v ON_ERROR_STOP=1 -f insforge/migrations/20261225_free_payments.sql
--
-- Can be run again: each constraint is dropped and added.
--
-- Tested on a local Postgres in memory (PGlite) by
-- app/lib/payments/free-payments-migration.test.ts.

BEGIN;

ALTER TABLE public.bookings DROP CONSTRAINT IF EXISTS bookings_payment_mode_check;
ALTER TABLE public.bookings ADD CONSTRAINT bookings_payment_mode_check
  CHECK (payment_mode IS NULL OR payment_mode IN ('deposit', 'full', 'bonus', 'gift', 'none', 'free'));

ALTER TABLE public.contact_bonuses DROP CONSTRAINT IF EXISTS contact_bonuses_paid_method_check;
ALTER TABLE public.contact_bonuses ADD CONSTRAINT contact_bonuses_paid_method_check
  CHECK (paid_method IS NULL OR paid_method IN ('cash', 'card', 'transfer', 'online', 'other', 'free'));

ALTER TABLE public.gift_cards DROP CONSTRAINT IF EXISTS gift_cards_paid_method_check;
ALTER TABLE public.gift_cards ADD CONSTRAINT gift_cards_paid_method_check
  CHECK (paid_method IS NULL OR paid_method IN ('cash', 'card', 'transfer', 'other', 'free'));

COMMIT;

-- ROLLBACK (the code that writes `free` gone first). The UPDATEs rewrite how
-- the free rows say they were paid; a free bonus would then read as sold at its
-- price:
--
--   UPDATE public.bookings SET payment_mode = 'none' WHERE payment_mode = 'free';
--   UPDATE public.contact_bonuses SET paid_method = 'other' WHERE paid_method = 'free';
--   UPDATE public.gift_cards SET paid_method = 'other' WHERE paid_method = 'free';
--   and the three constraints again without 'free'.
