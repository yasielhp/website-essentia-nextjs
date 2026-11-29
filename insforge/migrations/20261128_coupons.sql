-- APPLIED to the live database on 2026-11-28, and verified (see "Verify afterwards" below). (Was: NOT APPLIED.)
--
-- Discount coupons (docs/plans/2026-11-28-coupons-design.md, sections 4 and 11).
-- The centre creates a code in the dashboard, a visitor applies it in the
-- booking form's payment step, and the checkout charges the discounted price.
-- This file is the data side only: two tables, one column and two functions.
-- It is ADDITIVE: nothing the site runs today reads or writes any of it, so
-- the current code does not notice it, and it can be applied BEFORE the
-- deploy that uses it (see "ORDER").
--
-- WHAT IT ADDS.
--
--   coupons              one row per code. `code` is unique and upper case
--                        (3 to 32 of A-Z, 0-9, `_` and `-`); `name` is the
--                        team's own label; the discount is a percent (1 to
--                        99) or a fixed amount in CENTS (> 0), and the pair
--                        is checked together, so a 150 % or a -3 EUR coupon
--                        cannot be stored. `service_ids` (text, as
--                        `bookings.service_id` and `service_settings.id`
--                        are) and `tier_ids` (uuid, as `service_tiers.id`
--                        is) say what it applies to, both empty meaning
--                        everything; an array cannot hold a foreign key, so
--                        a stale id there is the application's to judge, and
--                        a NULL element is refused. `starts_at` / `ends_at`
--                        are optional, `max_redemptions` NULL is unlimited,
--                        `max_per_client` is per e-mail (default 1).
--                        `eligibility` is the who: `{"kind":"everyone"}`,
--                        `{"kind":"conditions",...}` or
--                        `{"kind":"segment",...}`. The CHECK only holds that
--                        it is an object with one of those three kinds
--                        (a missing `kind` is refused, not let through as a
--                        NULL); its inner shape belongs to the TypeScript
--                        schema, which is where it can change without DDL.
--                        `updated_at` has no trigger (the house has none for
--                        `campaigns` either): the administrators' action sets it.
--                        `created_by` points at auth.users (SET NULL), as
--                        `campaigns.created_by` does.
--
--   coupon_redemptions   one USE of a coupon: a photo, at the moment the
--                        checkout opened, of the code, the list price, the
--                        discount and the final price (so a later edit of the
--                        coupon never rewrites history). `booking_id` is
--                        UNIQUE: one coupon per booking, and the row goes
--                        with the booking (ON DELETE CASCADE). `coupon_id` is
--                        ON DELETE RESTRICT: a coupon that has been used is
--                        switched off, never deleted. `email` is stored lower
--                        case and trimmed and the table refuses anything
--                        else. `contact_id` is SET NULL when the contact goes.
--                        The amounts are integer cents, the final price is at
--                        least 100 (the bank does not charge 0 EUR and the
--                        design allows no free session), and
--                        list = discount + final. There is NO status column:
--                        a use counts while its booking is not `cancelled`,
--                        so an unpaid web booking that the cron cancels after
--                        30 minutes, a cancellation by link and one by the
--                        team all free the use with no code of their own.
--                        One index, (coupon_id, email): its first column
--                        serves every count of a coupon and the foreign key's
--                        own check, so a second one on (coupon_id) alone
--                        would only be written twice.
--
--   bookings.coupon_id   the coupon the client chose for that booking, NULL
--                        for all the rows there are today (a nullable column
--                        with no default is a catalogue change, no rewrite).
--                        ON DELETE RESTRICT, unlike the booking's other links:
--                        a coupon that a booking points at is never deleted
--                        from under it. Nothing deletes coupons (they are
--                        switched off with `active`), and a delete that
--                        silently emptied this column would let the checkout
--                        charge a price the client did not see: she saw the
--                        discount on screen, and the amount charged must
--                        stay the amount shown. The index is partial (rows
--                        with a coupon only): it is for "bookings of this
--                        coupon" and for the foreign key's own check when a
--                        coupon is deleted, and the bookings with none stay
--                        out of it.
--
--   reserve_coupon(...)  takes a use for a booking, or says why not, in ONE
--                        transaction. It locks the coupon's row, so two people
--                        after the last use are served one after the other and
--                        the second one is answered `exhausted`; that lock is
--                        the whole point of putting the count in the database
--                        and not in the application. Answers: `ok`,
--                        `not_found`, `changed`, `inactive`, `not_started`,
--                        `expired`, `exhausted`, `client_limit`.
--                        The TypeScript rules (app/lib/coupons/rules.ts) judge
--                        the dates, the scope and the eligibility FIRST; the
--                        function repeats active and the dates only as a
--                        net, and owns the two counts, which only the
--                        database can do without a race. A coupon is valid
--                        from `starts_at` INCLUDED up to `ends_at` INCLUDED, as
--                        rules.ts reads it: `not_started` is
--                        `now() < starts_at` and `expired` is
--                        `now() > ends_at`, never `>=`.
--
--     LOCKS. The coupon's row first, then the booking's, both FOR NO KEY
--     UPDATE and always in that order. Not FOR UPDATE: a foreign key check
--     (an INSERT into coupon_redemptions, or an UPDATE of bookings.coupon_id
--     when the client swaps coupon) takes FOR KEY SHARE on the row it points
--     at, and FOR UPDATE conflicts with KEY SHARE where NO KEY UPDATE does not.
--     With FOR UPDATE on the coupon, a writer that holds the booking's row and
--     waits for KEY SHARE on the coupon, against this function that holds the
--     coupon and waits for the booking, is a deadlock; with NO KEY UPDATE the
--     two only queue. NO KEY UPDATE still conflicts with itself, which is what
--     serialises two reservations of one coupon, and with the UPDATE of a
--     booking's status (the webhook, the cron, a cancellation), which is what
--     keeps a booking from being cancelled or paid between the guard below and
--     the write.
--
--     THE BOOKING IS OPEN. The booking must exist, be `pending` and have
--     `payment_status` `pending` or `failed` (a refused attempt may try
--     again); otherwise the function RAISES (check_violation, 23514) and
--     writes nothing. A draft, a confirmed, a paid, a refunded or a cancelled
--     booking never gets a redemption written or rewritten: the amounts of a
--     settled booking are what was charged. It raises and does not answer
--     because no client reaches that state through the form (the checkout
--     opens only on a pending booking the browser holds the claim of): it is
--     the caller's bug or a race, and the caller treats it as "no coupon".
--
--     THE BOOKING CARRIES THIS COUPON. The booking's `coupon_id`, read under
--     the lock above, must be the coupon being reserved; otherwise the answer
--     is `changed` and nothing is written. The coupon of a booking is chosen
--     by `setBookingCoupon` (apply, swap, remove) and the checkout reserves
--     what it READ, so another tab can move the booking in between. Without
--     this check a stale reservation of coupon A, arriving after the booking
--     was swapped to B and B's use reserved, would REPLACE B's row with A's
--     (`ON CONFLICT (booking_id)` below), and B's per-client limit would be
--     dodged; arriving after A was removed, it would leave a use no booking
--     carries. It is an ANSWER and not a raise, because it is an ordinary
--     race between two tabs of one client and not a caller's bug: the caller
--     answers "the booking changed, reload", detaches nothing (the booking
--     now carries something else, or nothing) and opens no payment. It is
--     judged before the coupon's own state: a booking that no longer carries
--     the coupon has no business asking whether it is on.
--
--     THE E-MAIL IS THE BOOKING'S. `lower(btrim(bookings.email))` of
--     p_booking_id must equal `lower(btrim(p_email))`, or it raises: without
--     it the per-client limit could be dodged by passing another address for
--     the same booking, and the redemption would name somebody who did not
--     book. `btrim` strips only ASCII spaces, while `normalizeEmail`
--     (app/utils/contact.ts) trims every kind of whitespace (tabs, line
--     breaks, no-break spaces) and lowers the case. So the CALLER must always
--     pass the already normalised address OF THE BOOKING
--     (`normalizeEmail(booking.email)`), never what a person typed; the guard
--     compares it with the booking's own address. A booking whose stored
--     address carries such a stray character will not match and raises: no
--     coupon, never a wrong one.
--
--     LIVE USES. A use is live when its booking is not `cancelled`. The
--     caller's OWN booking is left out of both counts: a client who goes to
--     the bank, comes back without paying and pays again calls this again for
--     the same booking, and must never be locked out by her own earlier
--     reservation. Reserving again for the same booking REPLACES its row
--     (coupon, code, e-mail, contact and the three amounts: she may have
--     swapped coupon, or the price changed), and never adds a second one.
--     Another booking on a one-use coupon gets `exhausted`. The per-client
--     count is by the normalised e-mail, which is the booking's own (above):
--     `lower(btrim(...))` here must stay in step with `normalizeEmail`, which
--     the application applies first, as consent.ts is kept in step with
--     upsert_contact: the e-mail is normalised in ONE place in the code and
--     this is only the net behind it.
--     Known and accepted: a CANCELLED booking can come back to life, and its
--     use with it. The main route is the Redsys webhook
--     (app/services/booking-payments.service.ts): a web booking the cron
--     released after 30 minutes comes back confirmed when the bank answers for
--     money already taken; the refund code can also bring one back. Its
--     redemption row is still there, so its use is live again and a coupon can
--     end one over its limit. There is no guard in the database for it: the
--     discount is already charged, and refusing that booking its place to
--     keep a count exact would be worse than one use too many.
--     The dashboard counts live uses with the SAME predicate (the booking's
--     status is not `cancelled`), so what it shows is what this decides on.
--     WHO OWNS THE ROW. The application's CHECKOUT owns a booking's
--     `coupon_redemptions` row: it writes it through this function when it
--     opens an order for a booking that carries a coupon (a swap is this
--     function REPLACING the row, `ON CONFLICT (booking_id)`), and it frees
--     the row with `release_coupon_use` (below) once it has priced an order for
--     a booking that carries NO coupon, so a row never outlives the coupon its
--     booking carries past the next order. Nothing else writes it. In particular `setBookingCoupon` (the payment
--     step's apply, swap and remove) only writes `bookings.coupon_id` and
--     NEVER touches this table: an order already open at the bank was priced
--     with the coupon, and the Redsys notification judges a payment only
--     against the booking's price, so freeing the use while that order is open
--     would let the discounted payment land with no use counted against the
--     coupon (and, repeated, would get round `max_per_client`). Until the next
--     order is opened the row therefore keeps counting, which is the safe
--     side: it can only make a coupon look used up for a moment, never give
--     one away.
--
--     Why plpgsql, VOLATILE and not STABLE. The lock is taken by the first
--     statement and the counts are LATER statements: in READ COMMITTED each
--     statement takes a fresh snapshot, so the counts see what the previous
--     holder of the lock committed. A STABLE function would reuse the
--     caller's snapshot and count as of before the wait, which defeats the
--     lock. Nothing here may be marked STABLE or IMMUTABLE.
--
--     A bad call (a booking that does not exist or is not open, an e-mail that
--     is not the booking's, amounts that break the table's CHECKs) is NOT an
--     answer: it raises (check_violation, 23514, or a NOT NULL violation) and
--     nothing is written, so the caller must treat an error as "no coupon, no
--     payment opened".
--
--   release_coupon_use(p_booking_id)
--                        frees a booking's use WHEN THE BOOKING CARRIES NO
--                        COUPON, atomically. The checkout calls it right after
--                        it has written a price without a discount for a
--                        booking that carries none (a coupon she took off, or
--                        one the online discount beat), so the row of an
--                        earlier order stops counting. A plain
--                        `DELETE ... WHERE booking_id` sent by the application
--                        would be a race: between the checkout's
--                        write and its delete, another tab of the same client
--                        can apply a coupon, press Pay and reserve a use for
--                        the very same booking (the checkout runs the release
--                        after its answer, so the gap is not even bounded by
--                        the request), and the late delete would remove a LIVE
--                        use, with the discount about to be charged. So the
--                        decision and the delete are ONE transaction here:
--                        the booking's row is locked FOR NO KEY UPDATE, only
--                        if its `coupon_id` IS NULL, and the row is deleted
--                        only if that lock was got. The lock is the same one
--                        `reserve_coupon` takes on the booking, so the two are
--                        serialised: a reservation that holds the lock is
--                        waited for, and the booking's `coupon_id` is read
--                        AGAIN once the lock is got (in READ COMMITTED a
--                        locking statement re-evaluates its WHERE against the
--                        latest committed version of a row that changed after
--                        its snapshot), so a coupon applied while this
--                        waited, or just before it locked, leaves the use
--                        alone; a reservation that comes
--                        after waits for this transaction and writes its row
--                        once this one has deleted the old. A booking that
--                        does not exist, or that carries a coupon, is a
--                        no-op, never an error. It takes only the booking's
--                        lock, and `reserve_coupon` takes the coupon's first
--                        and the booking's second, so the two cannot deadlock
--                        (neither holds the booking while it waits for the
--                        coupon). It returns nothing.
--
-- SECURITY, by the rules in CLAUDE.md for new internal tables and functions.
-- Read on the live database on 2026-11-28 (pg_roles, pg_default_acl, pg_proc):
--
--   - The service key runs as `project_admin` (not a superuser, BYPASSRLS),
--     which is also the role the CLI is when this is applied and so the OWNER
--     of everything created here. The schema's default privileges
--     (`pg_default_acl` on `public`, tables made by `project_admin`) give
--     `anon` and `authenticated` `arwd` (SELECT, INSERT, UPDATE, DELETE) on
--     every new table, and functions made by `project_admin` have a NULL ACL,
--     which means EXECUTE for PUBLIC.
--   - Both tables: ENABLE ROW LEVEL SECURITY and NO policies, and INSERT,
--     UPDATE and DELETE revoked from `anon` and `authenticated` in this same
--     file. SELECT is NOT revoked: it stays granted to them, and what keeps
--     the table closed to the public key is row level security with no
--     policy (every read returns zero rows). That is the rule of the other
--     internal tables (`campaigns`, the STOP list's table); the
--     revoke of the writes is what makes sure a table whose RLS were ever
--     turned off still cannot be WRITTEN with the public key. They hold
--     customers' e-mails, so never add a policy here.
--   - Neither function is SECURITY DEFINER: each runs as its caller, which is
--     the service key, and needs no more than that. Postgres grants EXECUTE
--     to PUBLIC on every new function, so it is revoked from PUBLIC, `anon`
--     and `authenticated` in the same file, for each: only the server, with
--     the service key, calls them, and nothing on the browser's side may (the
--     guard tests that follow every `.rpc` call are to pin their callers). No grant
--     is added back: as the owner `project_admin` keeps its EXECUTE (the live `upsert_contact` and
--     `check_email_role` read `{project_admin=X/project_admin}` after the
--     same revoke, and the service key calls both).
--   - A function that is dropped and created again gets PUBLIC's EXECUTE
--     back: repeat the REVOKE if you ever do.
--
-- ORDER.
--
--   1. Review, then apply this (it needs no deploy first: the current code
--      does not touch these objects) and verify (below). The coupon code
--      cannot work before it, so apply it before that deploy.
--   2. Deploy the code that uses it (this branch).
--   3. Change the first line of this file to say when it was applied.
--
--   Steps 1 and 3 were done on 2026-11-28; step 2 is still to do.
--
-- Can be run again: the tables, the column and the indexes are created if
-- missing and the function is replaced. A table that already exists is NOT
-- altered by a second run (CREATE TABLE IF NOT EXISTS), so change a
-- definition with a new migration, not by editing this one after applying.
--
-- Apply with the command in CLAUDE.md (comments and BEGIN/COMMIT stripped; the
-- `$$` of the function survives because the file arrives through `$(...)`, and
-- every comment is at the start of its line so the filter takes them all):
--   npx -y @insforge/cli@latest db query "$(grep -v '^--' insforge/migrations/20261128_coupons.sql | grep -v -E '^(BEGIN|COMMIT);$')"
-- A string that opens with a comment is read by the CLI as an option and
-- nothing is applied, which looks like success: always verify afterwards.
--
-- The ALTER TABLE on bookings and the foreign keys to it need locks that queue
-- behind any long transaction and, while they queue, every later read and
-- write of bookings queues behind them. The live CLI refuses any statement
-- that changes session configuration (a SET LOCAL lock_timeout is not sent),
-- so the safeguard is to apply at a quiet moment and check first that nothing
-- is open:
--
--   SELECT (SELECT count(*) FROM pg_locks WHERE locktype = 'virtualxid'
--             AND pid <> pg_backend_pid()) AS other_open_transactions,
--          (SELECT count(*) FROM pg_locks
--             WHERE relation = 'public.bookings'::regclass) AS locks_on_bookings,
--          (SELECT count(*) FROM pg_locks WHERE NOT granted) AS waiting_locks,
--          (SELECT count(*) FROM pg_prepared_xacts) AS prepared_xacts;
--
-- (`pg_stat_activity` is useless here: the CLI's role cannot see the other
-- sessions' transactions, every row reads "insufficient privilege".) Expected:
-- other_open_transactions 0 and locks_on_bookings 0. If a long transaction is
-- open, the ALTER waits for it for up to the server's statement_timeout (30 s
-- today), the site's bookings queue behind it, and then the whole string fails
-- with nothing applied: run it again at a quieter moment.
--
-- The table is small (209 bookings) and the statements are instant once they
-- hold their locks.
--
-- Verify afterwards:
--
--   SELECT c.relname, c.relrowsecurity FROM pg_class c
--   WHERE c.relnamespace = 'public'::regnamespace
--     AND c.relname IN ('coupons', 'coupon_redemptions');
--   -- expected: two rows, relrowsecurity true on both
--
--   SELECT tablename, policyname FROM pg_policies
--   WHERE schemaname = 'public' AND tablename IN ('coupons', 'coupon_redemptions');
--   -- expected: no rows
--
--   SELECT t.tbl, r.rolname,
--          has_table_privilege(r.rolname, t.tbl, 'SELECT') AS can_select,
--          has_table_privilege(r.rolname, t.tbl, 'INSERT') AS can_insert,
--          has_table_privilege(r.rolname, t.tbl, 'UPDATE') AS can_update,
--          has_table_privilege(r.rolname, t.tbl, 'DELETE') AS can_delete
--   FROM (VALUES ('public.coupons'), ('public.coupon_redemptions')) AS t(tbl)
--   CROSS JOIN (VALUES ('anon'), ('authenticated'), ('project_admin')) AS r(rolname)
--   ORDER BY 1, 2;
--   -- expected: anon and authenticated: can_select true (row level security
--   -- with no policy returns nothing), INSERT, UPDATE and DELETE false;
--   -- project_admin: all true
--
--   SELECT p.proname, r.rolname,
--          has_function_privilege(r.rolname, p.oid, 'EXECUTE') AS can_execute
--   FROM pg_proc p
--   CROSS JOIN (VALUES ('anon'), ('authenticated'), ('project_admin')) AS r(rolname)
--   WHERE p.pronamespace = 'public'::regnamespace
--     AND p.proname IN ('reserve_coupon', 'release_coupon_use')
--   ORDER BY 1, 2;
--   -- expected: for each of the two functions: false, false, true
--
--   SELECT proname, prosecdef, provolatile, proacl FROM pg_proc
--   WHERE pronamespace = 'public'::regnamespace
--     AND proname IN ('reserve_coupon', 'release_coupon_use')
--   ORDER BY 1;
--   -- expected: prosecdef f, provolatile v, proacl {project_admin=X/project_admin}
--   -- on both rows
--
--   SELECT column_name, data_type, is_nullable FROM information_schema.columns
--   WHERE table_schema = 'public' AND table_name = 'bookings' AND column_name = 'coupon_id';
--   -- expected: coupon_id | uuid | YES
--
--   SELECT conname, confdeltype FROM pg_constraint
--   WHERE conrelid = 'public.bookings'::regclass AND conname = 'bookings_coupon_id_fkey';
--   -- expected: one row, confdeltype r (RESTRICT)
--
--   SELECT indexname FROM pg_indexes
--   WHERE schemaname = 'public'
--     AND tablename IN ('coupons', 'coupon_redemptions', 'bookings')
--     AND indexname LIKE '%coupon%' ORDER BY 1;
--   -- expected: these six, in some order: bookings_coupon_id_idx,
--   --   coupon_redemptions_booking_id_key, coupon_redemptions_coupon_email_idx,
--   --   coupon_redemptions_pkey, coupons_code_key, coupons_pkey
--
-- The behaviour of both functions is tested on a local Postgres in
-- app/lib/coupons/reserve-coupon.test.ts, which applies this very file. What a
-- local test cannot show is two transactions racing for the last use on the
-- real database: that is tested with a throwaway coupon and two throwaway
-- bookings that are deleted afterwards. It writes rows, so it waits for the
-- owner's approval (design, section 12).
--
-- ROLLING THE CODE BACK is safe with this applied while no coupon has been
-- used: the old code does not know these objects and the column is nullable.
-- After a first use, the old checkout charges the full price on a pending
-- booking that carries a coupon (a use already reserved keeps counting until
-- its booking is cancelled), and an overpayment debt (`refund_owed`, reason
-- `overpaid`) on a booking that stays paid is no longer shown nor markable:
-- run step H of docs/plans/2026-11-28-coupons-apply.md after a rollback.
-- Rolling THIS back with the coupon
-- code deployed switches coupons off in the booking form and the checkout
-- (they would error on the missing objects): roll the code back first. The
-- rollback is the last block of this file.

BEGIN;

CREATE TABLE IF NOT EXISTS coupons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9_-]{3,32}$'),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  discount_type text NOT NULL CHECK (discount_type IN ('percent', 'fixed')),
  discount_value integer NOT NULL,
  service_ids text[] NOT NULL DEFAULT '{}' CHECK (array_position(service_ids, NULL::text) IS NULL),
  tier_ids uuid[] NOT NULL DEFAULT '{}' CHECK (array_position(tier_ids, NULL::uuid) IS NULL),
  starts_at timestamptz,
  ends_at timestamptz,
  max_redemptions integer CHECK (max_redemptions IS NULL OR max_redemptions > 0),
  max_per_client integer NOT NULL DEFAULT 1 CHECK (max_per_client >= 1),
  eligibility jsonb NOT NULL DEFAULT '{"kind":"everyone"}'::jsonb,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  CONSTRAINT coupons_discount_check CHECK (
    (discount_type = 'percent' AND discount_value BETWEEN 1 AND 99)
    OR (discount_type = 'fixed' AND discount_value > 0)
  ),
  CONSTRAINT coupons_dates_check CHECK (
    starts_at IS NULL OR ends_at IS NULL OR ends_at > starts_at
  ),
  CONSTRAINT coupons_eligibility_check CHECK (
    jsonb_typeof(eligibility) = 'object'
    AND COALESCE(eligibility->>'kind', '') IN ('everyone', 'conditions', 'segment')
  )
);

ALTER TABLE coupons ENABLE ROW LEVEL SECURITY;
REVOKE INSERT, UPDATE, DELETE ON coupons FROM anon, authenticated;

CREATE TABLE IF NOT EXISTS coupon_redemptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  coupon_id uuid NOT NULL REFERENCES coupons(id) ON DELETE RESTRICT,
  booking_id uuid NOT NULL UNIQUE REFERENCES bookings(id) ON DELETE CASCADE,
  email text NOT NULL CHECK (email <> '' AND email = lower(btrim(email))),
  contact_id uuid REFERENCES contacts(id) ON DELETE SET NULL,
  code text NOT NULL,
  list_cents integer NOT NULL,
  discount_cents integer NOT NULL,
  final_cents integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT coupon_redemptions_amounts_check CHECK (
    discount_cents > 0
    AND final_cents >= 100
    AND list_cents = discount_cents + final_cents
  )
);

ALTER TABLE coupon_redemptions ENABLE ROW LEVEL SECURITY;
REVOKE INSERT, UPDATE, DELETE ON coupon_redemptions FROM anon, authenticated;

CREATE INDEX IF NOT EXISTS coupon_redemptions_coupon_email_idx
  ON coupon_redemptions (coupon_id, email);

ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS coupon_id uuid REFERENCES coupons(id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS bookings_coupon_id_idx
  ON bookings (coupon_id)
  WHERE coupon_id IS NOT NULL;

CREATE OR REPLACE FUNCTION reserve_coupon(
  p_coupon_id uuid,
  p_booking_id uuid,
  p_email text,
  p_list_cents integer,
  p_discount_cents integer,
  p_final_cents integer
)
RETURNS text
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_coupon coupons%ROWTYPE;
  v_booking bookings%ROWTYPE;
  v_email text := lower(btrim(p_email));
  v_live integer;
BEGIN
  SELECT * INTO v_coupon FROM coupons WHERE id = p_coupon_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;

  SELECT * INTO v_booking FROM bookings WHERE id = p_booking_id FOR NO KEY UPDATE;
  IF NOT FOUND
     OR v_booking.status IS DISTINCT FROM 'pending'
     OR COALESCE(v_booking.payment_status NOT IN ('pending', 'failed'), true)
     OR lower(btrim(v_booking.email)) IS DISTINCT FROM v_email THEN
    RAISE EXCEPTION 'booking % is not open for a coupon', p_booking_id
      USING ERRCODE = 'check_violation';
  END IF;

  IF v_booking.coupon_id IS DISTINCT FROM p_coupon_id THEN
    RETURN 'changed';
  END IF;

  IF NOT v_coupon.active THEN
    RETURN 'inactive';
  END IF;
  IF v_coupon.starts_at IS NOT NULL AND now() < v_coupon.starts_at THEN
    RETURN 'not_started';
  END IF;
  IF v_coupon.ends_at IS NOT NULL AND now() > v_coupon.ends_at THEN
    RETURN 'expired';
  END IF;

  IF v_coupon.max_redemptions IS NOT NULL THEN
    SELECT count(*) INTO v_live
      FROM coupon_redemptions r
      JOIN bookings b ON b.id = r.booking_id
     WHERE r.coupon_id = p_coupon_id
       AND b.status <> 'cancelled'
       AND r.booking_id <> p_booking_id;
    IF v_live >= v_coupon.max_redemptions THEN
      RETURN 'exhausted';
    END IF;
  END IF;

  SELECT count(*) INTO v_live
    FROM coupon_redemptions r
    JOIN bookings b ON b.id = r.booking_id
   WHERE r.coupon_id = p_coupon_id
     AND r.email = v_email
     AND b.status <> 'cancelled'
     AND r.booking_id <> p_booking_id;
  IF v_live >= v_coupon.max_per_client THEN
    RETURN 'client_limit';
  END IF;

  INSERT INTO coupon_redemptions (
    coupon_id, booking_id, email, contact_id, code,
    list_cents, discount_cents, final_cents
  )
  VALUES (
    p_coupon_id,
    p_booking_id,
    v_email,
    v_booking.contact_id,
    v_coupon.code,
    p_list_cents,
    p_discount_cents,
    p_final_cents
  )
  ON CONFLICT (booking_id) DO UPDATE SET
    coupon_id = EXCLUDED.coupon_id,
    email = EXCLUDED.email,
    contact_id = EXCLUDED.contact_id,
    code = EXCLUDED.code,
    list_cents = EXCLUDED.list_cents,
    discount_cents = EXCLUDED.discount_cents,
    final_cents = EXCLUDED.final_cents;

  RETURN 'ok';
END
$$;

REVOKE EXECUTE ON FUNCTION reserve_coupon(uuid, uuid, text, integer, integer, integer) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION release_coupon_use(p_booking_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
BEGIN
  PERFORM 1 FROM bookings WHERE id = p_booking_id AND coupon_id IS NULL FOR NO KEY UPDATE;
  IF FOUND THEN
    DELETE FROM coupon_redemptions WHERE booking_id = p_booking_id;
  END IF;
END
$$;

REVOKE EXECUTE ON FUNCTION release_coupon_use(uuid) FROM PUBLIC, anon, authenticated;

COMMIT;

-- ROLLBACK (do not run it with the coupon code deployed; in this order, each
-- object is what the next one points at):
--
--   DROP FUNCTION IF EXISTS release_coupon_use(uuid);
--   DROP FUNCTION IF EXISTS reserve_coupon(uuid, uuid, text, integer, integer, integer);
--   DROP INDEX IF EXISTS bookings_coupon_id_idx;
--   ALTER TABLE bookings DROP COLUMN IF EXISTS coupon_id;
--   DROP TABLE IF EXISTS coupon_redemptions;
--   DROP TABLE IF EXISTS coupons;
--
-- Dropping the column forgets which coupon each booking had; the redemptions
-- (the record of what was given) go with their table, so export them first if
-- they matter. No extension was added, so none is dropped.
