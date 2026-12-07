-- APPLIED to the live database on 2026-12-07 (the VPS, as `postgres`, at the owner's go-ahead, before the corrections were deployed), and verified: the table exists owned by `postgres`, RLS on, no policy, nothing at all for `anon` or `authenticated`, SELECT, INSERT and UPDATE (no DELETE, no TRUNCATE) for the service key, its 20 constraints and 6 indexes, no rows. (Was: NOT APPLIED YET. The code stays dark until `GIFTS_ON_SALE` is turned on.)
--
-- Gift cards (docs/plans/2026-12-07-correcciones-web-plan.md, phase 4A): one
-- session of ONE treatment bought online by somebody and delivered by email to
-- somebody else. Never an amount: the card is for the treatment, at the price
-- of the day it was bought, and it keeps that price whatever the centre
-- charges later.
--
-- WHAT IT ADDS (one new table; nothing existing is altered, and in particular
-- NOTHING changes in `bookings` or its constraints: the booking a card is
-- redeemed against is only pointed at from here):
--
--   gift_cards
--     code                  `ESS-XXXXXXXX`, NULL until the payment is recorded,
--                           UNIQUE (NULLs do not clash). Written by the webhook
--                           in the same write that marks the card paid.
--     status                `pending` (created before the bank) | `paid` |
--                           `delivered` (the card went to the recipient) |
--                           `redeemed` | `cancelled` | `failed` (the bank
--                           refused it). A CHECK keeps a paid, delivered or
--                           redeemed card from existing without its code, its
--                           payment time and its expiry.
--     tier_id, service_id   the session type given (ON DELETE RESTRICT: a card
--                           that was sold is never orphaned) and its service.
--     treatment_name,       a SNAPSHOT of what was bought, written when the
--     treatment_minutes,    order was made: a session type renamed, resized or
--     price_cents           repriced afterwards changes nothing on the card.
--     sender_*, recipient_* names and emails. The recipient's come from
--                           ANOTHER person (the sender): personal data of
--                           somebody who gave us nothing. Never in a log.
--     message               the dedication, plain text, at most 500.
--     deliver_on            the Canary day to send the card; NULL is right
--                           after the payment.
--     locale                `es | en`: the language of both emails.
--     redsys_order          the bank's order number (`<8 digits>G<3 digits>`),
--                           UNIQUE and written with the row: the webhook finds
--                           the card by it, AFTER the booking and bonus lookups
--                           missed.
--     amount_paid_cents     what the bank said it collected.
--     payment_flag          NULL, or `amount_mismatch` / `amount_unreadable`
--                           when that is not `price_cents`: the payment is
--                           recorded all the same and the office checks it.
--     paid_at, expires_at   the payment's instant and the LAST day the card
--                           works (a calendar day, Canary, inclusive).
--     receipt_claimed_at    stamped BEFORE the sender's receipt is sent and
--                           given back only when Resend explicitly refused it.
--     delivery_claimed_at   the same for the recipient's card.
--     delivered_at,         when it was sent / when the team redeemed it.
--     redeemed_at
--     redeemed_booking_id   the booking the team made for it, if they say
--                           (ON DELETE SET NULL). No money field of that
--                           booking is touched by the card.
--
-- SECURITY, by the rules in CLAUDE.md for new internal tables:
--
--   - ENABLE ROW LEVEL SECURITY and NO policies: only the service key reads or
--     writes it. Nothing in the browser may name the table.
--   - REVOKE ALL from `anon` and `authenticated` (INSERT, UPDATE and DELETE as
--     the house rule says, and SELECT too: the table holds the names and
--     emails of two people and the codes that are worth a session; if RLS were
--     ever turned off the public key must still read nothing). The schema's
--     default privileges would otherwise give both roles every privilege on a
--     new table.
--   - An explicit GRANT to `service_role` (a restore does not carry defaults):
--     SELECT, INSERT and UPDATE. NO DELETE: a card that was sold is history; it
--     is cancelled, never removed.
--   - No function is created, so there is no EXECUTE to revoke.
--
-- ORDER: apply this FIRST, then deploy. As `postgres` through the SSH tunnel
-- to the VPS, in one transaction:
--   psql "$TARGET_DATABASE_URL" -v ON_ERROR_STOP=1 -f insforge/migrations/20261207_gift_cards.sql
-- Then change the first line of this file to say when it was applied (and the
-- line its test pins).
--
-- WITHOUT THE TABLE (the code deployed before it): every read answers "none"
-- and the checkout cannot create an order (it answers 500 `order_failed` and
-- starts no payment); the webhook, finding no gift, logs and acknowledges. It
-- is dark anyway: the checkout answers 404 while `GIFTS_ON_SALE` is off.
--
-- Can be run again: the table and indexes are created if missing (an existing
-- table is NOT altered: change a definition with a new migration), and the
-- REVOKEs and GRANTs are idempotent.
--
-- Verify afterwards:
--
--   SELECT relname, relrowsecurity FROM pg_class
--   WHERE relnamespace = 'public'::regnamespace AND relname = 'gift_cards';
--   -- expected: true
--
--   SELECT policyname FROM pg_policies
--   WHERE schemaname = 'public' AND tablename = 'gift_cards';
--   -- expected: no rows
--
--   SELECT r.rolname,
--          has_table_privilege(r.rolname, 'public.gift_cards', 'SELECT') AS can_select,
--          has_table_privilege(r.rolname, 'public.gift_cards', 'INSERT') AS can_insert,
--          has_table_privilege(r.rolname, 'public.gift_cards', 'UPDATE') AS can_update,
--          has_table_privilege(r.rolname, 'public.gift_cards', 'DELETE') AS can_delete
--   FROM (VALUES ('anon'), ('authenticated'), ('service_role')) AS r(rolname)
--   ORDER BY 1;
--   -- expected: anon and authenticated all false; service_role true, true, true, false
--
-- What this file does is tested on a local Postgres in memory (PGlite) by
-- app/lib/gifts/gift-cards-migration.test.ts, which applies this very file
-- twice and uses the roles of Supabase.

BEGIN;

CREATE TABLE IF NOT EXISTS public.gift_cards (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code                text CHECK (code IS NULL OR code ~ '^ESS-[A-HJKMNP-Z2-9]{8}$'),
  status              text NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending', 'paid', 'delivered', 'redeemed', 'cancelled', 'failed')),
  tier_id             uuid NOT NULL REFERENCES public.service_tiers(id) ON DELETE RESTRICT,
  service_id          text NOT NULL,
  treatment_name      text NOT NULL CHECK (char_length(treatment_name) BETWEEN 1 AND 200),
  treatment_minutes   integer NOT NULL CHECK (treatment_minutes > 0),
  price_cents         integer NOT NULL CHECK (price_cents > 0),
  sender_name         text NOT NULL CHECK (char_length(sender_name) BETWEEN 1 AND 200),
  sender_email        text NOT NULL CHECK (char_length(sender_email) BETWEEN 3 AND 254),
  recipient_name      text NOT NULL CHECK (char_length(recipient_name) BETWEEN 1 AND 200),
  recipient_email     text NOT NULL CHECK (char_length(recipient_email) BETWEEN 3 AND 254),
  message             text CHECK (message IS NULL OR char_length(message) <= 500),
  deliver_on          date,
  locale              text NOT NULL CHECK (locale IN ('es', 'en')),
  redsys_order        text NOT NULL,
  amount_paid_cents   integer CHECK (amount_paid_cents IS NULL OR amount_paid_cents >= 0),
  payment_flag        text CHECK (payment_flag IS NULL OR payment_flag IN ('amount_mismatch', 'amount_unreadable')),
  paid_at             timestamptz,
  expires_at          date,
  receipt_claimed_at  timestamptz,
  delivery_claimed_at timestamptz,
  delivered_at        timestamptz,
  redeemed_at         timestamptz,
  redeemed_booking_id uuid REFERENCES public.bookings(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT gift_cards_code_key UNIQUE (code),
  CONSTRAINT gift_cards_redsys_order_key UNIQUE (redsys_order),
  -- A card the buyer has paid for always has its code, its payment and its expiry.
  CONSTRAINT gift_cards_paid_has_its_facts CHECK (
    status NOT IN ('paid', 'delivered', 'redeemed')
    OR (code IS NOT NULL AND paid_at IS NOT NULL AND expires_at IS NOT NULL)
  ),
  CONSTRAINT gift_cards_redeemed_has_its_time CHECK (
    status <> 'redeemed' OR redeemed_at IS NOT NULL
  )
);

-- The delivery cron: cards paid and not yet delivered, by the day they are due.
CREATE INDEX IF NOT EXISTS gift_cards_due_idx
  ON public.gift_cards (deliver_on NULLS FIRST)
  WHERE status = 'paid' AND delivered_at IS NULL;

-- The receipts still owed to a sender.
CREATE INDEX IF NOT EXISTS gift_cards_receipt_idx
  ON public.gift_cards (paid_at)
  WHERE receipt_claimed_at IS NULL AND status IN ('paid', 'delivered', 'redeemed');

-- The dashboard's list, newest first.
CREATE INDEX IF NOT EXISTS gift_cards_created_idx
  ON public.gift_cards (created_at DESC);

ALTER TABLE public.gift_cards ENABLE ROW LEVEL SECURITY;

-- Every privilege is taken off first, service_role's included: on the VPS the
-- schema's default privileges give service_role DELETE, TRUNCATE, REFERENCES
-- and TRIGGER on every new table (seen on 2026-12-07 with
-- whatsapp_agent_api_keys), so a GRANT alone would leave the delete it must
-- not have.
REVOKE ALL ON public.gift_cards FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.gift_cards TO service_role;

COMMIT;

-- ROLLBACK (the code that uses the table gone first):
--
--   DROP TABLE IF EXISTS public.gift_cards;
--
-- Every card in it is lost with it (a paid one is a session somebody is owed:
-- export the table first if it holds any). No extension or function was added,
-- so none is dropped.
