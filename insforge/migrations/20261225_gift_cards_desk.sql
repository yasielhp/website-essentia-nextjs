-- APPLIED to the live database on 2026-12-25 (the VPS, as `postgres`, at the owner's go-ahead, before the code that names these columns), and verified: both columns nullable, the CHECK and the foreign key in place, readable and writable by the service key alone; the table had no rows. (Was: NOT APPLIED YET.)
--
-- Gift cards sold at the desk (owner's decision, 2026-12-25): somebody buys the
-- card at the centre, pays there, and a member of the team creates it from the
-- dashboard. Until now a card only existed after a Redsys payment, so the table
-- had nowhere to say how it was paid or who made it.
--
-- WHAT IT ADDS (two columns of `gift_cards`, both NULL on every existing row;
-- nothing else is altered):
--
--   paid_method           how it was paid at the centre: `cash` | `card` |
--                         `transfer` | `other`, as a voucher sale records it.
--                         NULL is a card paid online.
--   created_by            the member of the team who created it, pointing at
--                         auth.users as `bonuses.created_by` and
--                         `coupons.created_by` do (ON DELETE SET NULL: the card
--                         stays). NULL is a card bought on the website.
--
-- A desk card has no bank order, and `redsys_order` stays NOT NULL UNIQUE: the
-- code gives it a number of its own, `<8 digits>D<3 digits>`.
--
-- SECURITY: no new grant or policy. The privileges of `20261207_gift_cards.sql`
-- are on the TABLE, so they cover new columns: `service_role` keeps SELECT,
-- INSERT and UPDATE (no DELETE), `anon` and `authenticated` keep nothing, and
-- RLS stays on with no policy. No function is created.
--
-- ORDER: apply this FIRST, then deploy. As `postgres` through the SSH tunnel
-- to the VPS, in one transaction:
--   psql "$TARGET_DATABASE_URL" -v ON_ERROR_STOP=1 -f insforge/migrations/20261225_gift_cards_desk.sql
-- Then change the first line of this file to say when it was applied (and the
-- line its test pins).
--
-- WITHOUT THE COLUMNS (the code deployed before it): the dashboard's list of
-- gift cards answers `failed` and no card can be created at the desk. The
-- website's purchase, the webhook and the delivery cron do not name them.
--
-- Can be run again: each column is added only if missing (an existing column is
-- NOT altered: change a definition with a new migration).
--
-- Verify afterwards:
--
--   SELECT column_name, data_type, is_nullable FROM information_schema.columns
--   WHERE table_schema = 'public' AND table_name = 'gift_cards'
--     AND column_name IN ('paid_method', 'created_by') ORDER BY 1;
--   -- expected: created_by uuid YES; paid_method text YES
--
--   SELECT pg_get_constraintdef(oid) FROM pg_constraint
--   WHERE conrelid = 'public.gift_cards'::regclass
--     AND conname IN ('gift_cards_paid_method_check', 'gift_cards_created_by_fkey');
--   -- expected: the four methods; REFERENCES auth.users(id) ON DELETE SET NULL
--
--   SELECT r.rolname,
--          has_column_privilege(r.rolname, 'public.gift_cards', 'paid_method', 'SELECT') AS can_select,
--          has_column_privilege(r.rolname, 'public.gift_cards', 'paid_method', 'INSERT') AS can_insert
--   FROM (VALUES ('anon'), ('authenticated'), ('service_role')) AS r(rolname)
--   ORDER BY 1;
--   -- expected: anon and authenticated false, false; service_role true, true
--
-- Tested on a local Postgres in memory (PGlite) by
-- app/lib/gifts/gift-cards-migration.test.ts, which applies the table's file
-- and then this one, each twice.

BEGIN;

ALTER TABLE public.gift_cards
  ADD COLUMN IF NOT EXISTS paid_method text
    CONSTRAINT gift_cards_paid_method_check
    CHECK (paid_method IS NULL OR paid_method IN ('cash', 'card', 'transfer', 'other'));

ALTER TABLE public.gift_cards
  ADD COLUMN IF NOT EXISTS created_by uuid
    CONSTRAINT gift_cards_created_by_fkey
    REFERENCES auth.users(id) ON DELETE SET NULL;

COMMIT;

-- ROLLBACK (the code that names the columns gone first):
--
--   ALTER TABLE public.gift_cards
--     DROP COLUMN IF EXISTS paid_method,
--     DROP COLUMN IF EXISTS created_by;
--
-- The record of how each desk sale was paid and who made it is lost; the cards
-- themselves stay.
