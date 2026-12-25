-- NOT APPLIED. Independent of the deploy: the code before it and after it both
-- work with and without it (`holdAllowed` in app/lib/bookings/public-booking.ts
-- lets everybody through while `public_holds` is missing).
--
-- Three findings of the audit of 2026-12-24. Safe to run twice.

BEGIN;

-- 16. A partner whose access was removed kept reading every booking she had
--     made: the policy looked at whose booking it was and never at the role.
DROP POLICY IF EXISTS partners_read_own_bookings ON public.bookings;
CREATE POLICY partners_read_own_bookings ON public.bookings
  FOR SELECT TO authenticated
  USING (
    partner_id = auth.uid()
    AND public.get_user_role(auth.uid()) = 'partner'
  );

-- 22. The team's Google tokens could be read by every account of the team
--     through the API. Only the server uses them, with the service key. The
--     grant of a whole table covers all its columns, so it is taken away and
--     given back column by column: A COLUMN ADDED TO `profiles` LATER HAS TO BE
--     GRANTED HERE TOO, or the browser gets «permission denied».
REVOKE SELECT, INSERT, UPDATE ON public.profiles FROM anon, authenticated;
DO $$
DECLARE
  columns text;
BEGIN
  SELECT string_agg(quote_ident(column_name), ', ')
    INTO columns
    FROM information_schema.columns
   WHERE table_schema = 'public'
     AND table_name = 'profiles'
     AND column_name NOT IN (
       'google_access_token', 'google_refresh_token', 'google_token_expires_at'
     );
  EXECUTE format(
    'GRANT SELECT (%1$s), INSERT (%1$s), UPDATE (%1$s) ON public.profiles TO anon, authenticated',
    columns
  );
END;
$$;

-- 21. How many hours each caller of the public booking form has taken lately,
--     shared by every instance. `caller` is a keyed hash: no address is kept.
--     The expiry cron deletes the rows after a day.
CREATE TABLE IF NOT EXISTS public.public_holds (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  caller text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS public_holds_caller_idx
  ON public.public_holds (caller, created_at);
ALTER TABLE public.public_holds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.public_holds FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.public_holds TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
