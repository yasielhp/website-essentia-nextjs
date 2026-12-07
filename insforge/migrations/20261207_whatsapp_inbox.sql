-- APPLIED to the live database on 2026-12-07 (the VPS, as `postgres`, at the owner's go-ahead), and verified: RLS on and no policy in both tables, nothing for `anon` or `authenticated` (not even SELECT), `record_whatsapp_inbound` executable by the service key only. The private bucket `whatsapp-media` was created the same day. (Was: NOT APPLIED YET.)
--
-- The WhatsApp inbox (docs/plans/2026-12-06-whatsapp-inbox-plan.md, "Datos"):
-- what clients write to the centre's number is recorded, and the team answers
-- from the dashboard. Until now the webhook read only the STOP/BAJA words and
-- the delivery states of what we sent: "nothing inbound is stored".
--
-- WHAT IT ADDS (all new; nothing existing is altered, so the code that is
-- deployed today ignores it and the migration can be applied BEFORE the deploy
-- that uses it):
--
--   whatsapp_conversations   one row per phone number.
--     phone                  E.164 (`+` and 8 to 15 digits), UNIQUE: a client
--                            is a number, not a contact (the phones of
--                            `contacts` are written any way, and two contacts
--                            can share one).
--     contact_id             the contact of that number, ON DELETE SET NULL;
--                            NULL when none matches or several do. Written by
--                            the webhook, which finds it with `matchByPhone`.
--     profile_name           the name of her WhatsApp profile, as Meta sent it.
--     status, handler        `open | closed` and `team | agent` (the agent is
--                            phase 2b: today always `team`).
--     last_inbound_at        her last message: the 24-hour window counts from
--                            here (Meta refuses free text past it, error 131047).
--     last_message_at,       what the list shows. Written by whoever records a
--     last_message_preview   message, in the same statement as the message.
--     (<= 200),
--     last_message_direction
--     unread_count           her messages nobody has opened.
--     unanswered_since       her first message since the last answer; cleared by
--                            an answer and by closing the conversation.
--     alerted_at             the office was emailed about that wait.
--
--   whatsapp_messages        one row per message, in either direction.
--     direction, author      `in | out`; `client | team | agent | system`.
--     author_user_id         the administrator who answered, ON DELETE SET NULL.
--     kind                   text, image, audio, video, document, sticker,
--                            location, contacts, reaction, button, interactive,
--                            template, unsupported.
--     body (<= 4096)         text, a caption, a button's text.
--     media (jsonb object)   { path, mime, size, sha256, filename, metaMediaId,
--                            state }, state `pending | stored | failed |
--                            too_large`. The inner shape is the TypeScript's
--                            (app/lib/whatsapp/inbox/types.ts), so it can change
--                            without DDL; the file itself lives in the PRIVATE
--                            bucket `whatsapp-media` (created apart: see below).
--     provider_id            Meta's `wamid`, UNIQUE: the key that makes a message
--                            Meta sends twice harmless, and the one the delivery
--                            states of what we send arrive under.
--     reply_to_provider_id   the message this one answers or reacts to.
--     status, error          `received | sending | sent | delivered | read |
--                            failed`; Meta's reason, or `[unconfirmed]`.
--
--   record_whatsapp_inbound  the ONE way an inbound message is recorded. In a
--                            single transaction it finds or creates the
--                            conversation by number, inserts the message
--                            `ON CONFLICT (provider_id) DO NOTHING` and, ONLY if
--                            a row was really inserted, moves the conversation:
--                            `status = 'open'`, `last_inbound_at`, `last_*`,
--                            `unread_count + 1`, `unanswered_since` (the earlier
--                            of what it was and this message's time). A message
--                            Meta sends again changes nothing and counts once.
--                            A message that arrives late (older than the last
--                            one) never shortens the window nor puts an older
--                            preview on the list, and a NULL never wipes a
--                            known profile name.
--                            THE LINK TO A CONTACT follows the look-up the
--                            webhook made (p_contact_resolved): true means it
--                            read the contacts and p_contact_id is its answer,
--                            the ONE contact that owns the number, or NULL for
--                            none or several, and the conversation is set to
--                            exactly that (a client who changed her number, a
--                            number given to somebody else, a second contact
--                            created with the same phone all UNLINK it); false
--                            (the default) means it could not read them and
--                            says nothing, so the link already there is kept
--                            and a NULL never wipes it. Whoever reads the
--                            conversation to act on a person (the agent, in
--                            2b) must still decide who she is from the NUMBER,
--                            at that moment, and never from this column.
--                            A REACTION (a thumbs-up on what we sent: very
--                            often on a booking notice) is stored and shown on
--                            the list's line, but it is nothing to answer: it
--                            does not count as unread, does not start a wait
--                            (so the office is never emailed about one), does
--                            not reopen a closed conversation and does not move
--                            `last_inbound_at`, because nobody has confirmed
--                            that Meta opens its 24-hour window for one: a
--                            window judged too short only sends the team to a
--                            template, one judged too long makes Meta refuse
--                            the text (131047).
--                            Parameters, all by name (PostgREST picks the
--                            function by the names it is sent; the last eight
--                            default (seven to NULL, p_contact_resolved to
--                            false), so a call that leaves a key out still
--                            finds it, but the caller should send all eleven,
--                            `null` and never `undefined`, which JSON drops):
--                              p_phone text, p_provider_id text, p_kind text,
--                              p_body text, p_media jsonb,
--                              p_reply_to_provider_id text,
--                              p_profile_name text, p_contact_id uuid,
--                              p_sent_at timestamptz, p_preview text,
--                              p_contact_resolved boolean
--                            Answers one row: conversation_id uuid, message_id
--                            uuid, inserted boolean (false: already recorded,
--                            message_id is the existing one).
--
-- Retention (12 months from the last message of a conversation, files
-- included) is NOT enforced by this file: it is the cron of the same plan
-- (task 9). Until it exists nothing is ever deleted.
--
-- SECURITY, by the rules in CLAUDE.md for new internal tables, and a little
-- more (a client may tell us things about her health on her own):
--
--   - ENABLE ROW LEVEL SECURITY and NO policies: only the service key reads or
--     writes them. The dashboard gets its data from the server's routes, never
--     from these tables, and nothing in the browser may name them.
--   - REVOKE ALL on both tables from `anon` and `authenticated`. That includes
--     the INSERT, UPDATE and DELETE the house rule names and also SELECT
--     (these tables hold what customers wrote to us: if RLS were ever turned
--     off, the public key must still read nothing), TRUNCATE and the rest. The
--     schema's default privileges would otherwise give both roles every
--     privilege on every new table.
--   - An explicit GRANT to `service_role` (Supabase's own default would give
--     it, but a restore does not carry defaults: say it here). `service_role`
--     has BYPASSRLS; it is the only role that can use these tables.
--   - The function is NOT SECURITY DEFINER (it runs as its caller, so it can
--     do nothing the caller's grants do not allow), and its EXECUTE is revoked
--     from PUBLIC, anon and authenticated and granted to `service_role` only.
--     Its only caller is the webhook (`app/api/webhooks/whatsapp/route.ts`).
--     A migration that DROPs and re-creates it gets PUBLIC's EXECUTE back:
--     repeat the REVOKE.
--
-- THE BUCKET is not made here (storage is not SQL): the private bucket
-- `whatsapp-media`, with no policy, so only the service key reaches it, is
-- made by `scripts/whatsapp-inbox/create-bucket.ts` (task 9). Files are kept
-- under `<conversation_id>/<message_id>.<ext>` and are shown through a
-- signed address of 60 seconds that the server gives only to an administrator.
--
-- ORDER (plan, "Orden de despliegue"): apply this and make the bucket FIRST,
-- then deploy the code. Apply as `postgres` (the owner of the app's tables)
-- through the SSH tunnel to the VPS, in one transaction:
--   psql "$TARGET_DATABASE_URL" -v ON_ERROR_STOP=1 -f insforge/migrations/20261207_whatsapp_inbox.sql
-- Then change the first line of this file to say when it was applied (and
-- the line its test pins).
--
-- Can be run again: the tables and indexes are created if missing (an existing
-- table is NOT altered: change a definition with a new migration), the function
-- is replaced with the same signature, and the REVOKEs and GRANTs are
-- idempotent.
--
-- Verify afterwards:
--
--   SELECT relname, relrowsecurity FROM pg_class
--   WHERE relnamespace = 'public'::regnamespace
--     AND relname IN ('whatsapp_conversations', 'whatsapp_messages');
--   -- expected: both true
--
--   SELECT tablename, policyname FROM pg_policies
--   WHERE schemaname = 'public'
--     AND tablename IN ('whatsapp_conversations', 'whatsapp_messages');
--   -- expected: no rows
--
--   SELECT r.rolname, t.relname,
--          has_table_privilege(r.rolname, t.oid, 'SELECT') AS can_select,
--          has_table_privilege(r.rolname, t.oid, 'INSERT') AS can_insert,
--          has_table_privilege(r.rolname, t.oid, 'UPDATE') AS can_update,
--          has_table_privilege(r.rolname, t.oid, 'DELETE') AS can_delete
--   FROM (VALUES ('anon'), ('authenticated'), ('service_role')) AS r(rolname),
--        pg_class t
--   WHERE t.relnamespace = 'public'::regnamespace
--     AND t.relname IN ('whatsapp_conversations', 'whatsapp_messages')
--   ORDER BY 2, 1;
--   -- expected: anon and authenticated all false; service_role all true
--
--   SELECT r.rolname,
--          has_function_privilege(r.rolname,
--            'public.record_whatsapp_inbound(text, text, text, text, jsonb, text, text, uuid, timestamptz, text, boolean)',
--            'EXECUTE') AS can_execute
--   FROM (VALUES ('anon'), ('authenticated'), ('service_role')) AS r(rolname)
--   ORDER BY 1;
--   -- expected: anon and authenticated false; service_role true
--
--   SELECT p.prosecdef FROM pg_proc p
--   WHERE p.oid = 'public.record_whatsapp_inbound(text, text, text, text, jsonb, text, text, uuid, timestamptz, text, boolean)'::regprocedure;
--   -- expected: false (not SECURITY DEFINER)
--
-- What this file does is tested on a local Postgres in memory (PGlite) by
-- app/lib/whatsapp/inbox/inbox-migration.test.ts, which applies this very file
-- twice and uses the roles of Supabase (`anon`, `authenticated`, and a
-- `service_role` that is NOT the owner and has BYPASSRLS).
--
-- ROLLING THE CODE BACK is safe: the old webhook goes back to storing nothing
-- and the tables stay (what arrived meanwhile is not recovered: Meta does not
-- send it again). Rolling THIS back is the block at the end of the file, and
-- needs the code that uses it gone first.

BEGIN;

CREATE TABLE IF NOT EXISTS public.whatsapp_conversations (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone                  text NOT NULL CHECK (phone ~ '^\+[0-9]{8,15}$'),
  contact_id             uuid REFERENCES public.contacts(id) ON DELETE SET NULL,
  profile_name           text CHECK (profile_name IS NULL OR char_length(profile_name) <= 200),
  status                 text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  handler                text NOT NULL DEFAULT 'team' CHECK (handler IN ('team', 'agent')),
  last_inbound_at        timestamptz,
  last_message_at        timestamptz,
  last_message_preview   text CHECK (last_message_preview IS NULL OR char_length(last_message_preview) <= 200),
  last_message_direction text CHECK (last_message_direction IS NULL OR last_message_direction IN ('in', 'out')),
  unread_count           integer NOT NULL DEFAULT 0 CHECK (unread_count >= 0),
  unanswered_since       timestamptz,
  alerted_at             timestamptz,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT whatsapp_conversations_phone_key UNIQUE (phone)
);

CREATE TABLE IF NOT EXISTS public.whatsapp_messages (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id      uuid NOT NULL REFERENCES public.whatsapp_conversations(id) ON DELETE CASCADE,
  direction            text NOT NULL CHECK (direction IN ('in', 'out')),
  author               text NOT NULL CHECK (author IN ('client', 'team', 'agent', 'system')),
  author_user_id       uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  kind                 text NOT NULL CHECK (kind IN (
                         'text', 'image', 'audio', 'video', 'document', 'sticker',
                         'location', 'contacts', 'reaction', 'button', 'interactive',
                         'template', 'unsupported')),
  body                 text CHECK (body IS NULL OR char_length(body) <= 4096),
  media                jsonb CHECK (media IS NULL OR jsonb_typeof(media) = 'object'),
  provider_id          text,
  reply_to_provider_id text,
  status               text NOT NULL CHECK (status IN (
                         'received', 'sending', 'sent', 'delivered', 'read', 'failed')),
  error                text,
  sent_at              timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT whatsapp_messages_provider_id_key UNIQUE (provider_id)
);

CREATE INDEX IF NOT EXISTS whatsapp_conversations_last_message_idx
  ON public.whatsapp_conversations (last_message_at DESC NULLS LAST);

CREATE INDEX IF NOT EXISTS whatsapp_conversations_unanswered_idx
  ON public.whatsapp_conversations (unanswered_since)
  WHERE unanswered_since IS NOT NULL;

CREATE INDEX IF NOT EXISTS whatsapp_conversations_contact_idx
  ON public.whatsapp_conversations (contact_id)
  WHERE contact_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS whatsapp_messages_conversation_idx
  ON public.whatsapp_messages (conversation_id, created_at, id);

CREATE INDEX IF NOT EXISTS whatsapp_messages_pending_media_idx
  ON public.whatsapp_messages (created_at)
  WHERE (media ->> 'state') = 'pending';

ALTER TABLE public.whatsapp_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_messages ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.whatsapp_conversations, public.whatsapp_messages FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.whatsapp_conversations, public.whatsapp_messages TO service_role;

CREATE OR REPLACE FUNCTION public.record_whatsapp_inbound(
  p_phone text,
  p_provider_id text,
  p_kind text,
  p_body text DEFAULT NULL,
  p_media jsonb DEFAULT NULL,
  p_reply_to_provider_id text DEFAULT NULL,
  p_profile_name text DEFAULT NULL,
  p_contact_id uuid DEFAULT NULL,
  p_sent_at timestamptz DEFAULT NULL,
  p_preview text DEFAULT NULL,
  p_contact_resolved boolean DEFAULT false
)
RETURNS TABLE (conversation_id uuid, message_id uuid, inserted boolean)
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
#variable_conflict use_column
DECLARE
  v_conversation uuid;
  v_message uuid;
  v_sent timestamptz := COALESCE(p_sent_at, now());
  v_preview text := left(COALESCE(p_preview, ''), 200);
  -- Whether the message is something to answer (see the header): a reaction is not.
  v_answerable boolean := p_kind IS DISTINCT FROM 'reaction';
BEGIN
  -- Already recorded: answer with it and touch nothing.
  SELECT m.id, m.conversation_id INTO v_message, v_conversation
    FROM public.whatsapp_messages m
   WHERE m.provider_id = p_provider_id;
  IF FOUND THEN
    RETURN QUERY SELECT v_conversation, v_message, false;
    RETURN;
  END IF;

  -- Find or create the conversation of this number, in one statement so two
  -- messages of a new client arriving together make one. A NULL never wipes
  -- what is already known, except the contact when the caller says it LOOKED
  -- (p_contact_resolved): then none or several owners is an answer and unlinks.
  INSERT INTO public.whatsapp_conversations AS c (phone, profile_name, contact_id)
  VALUES (p_phone, left(NULLIF(btrim(p_profile_name), ''), 200), p_contact_id)
  ON CONFLICT (phone) DO UPDATE SET
    profile_name = COALESCE(EXCLUDED.profile_name, c.profile_name),
    contact_id = CASE
      WHEN p_contact_resolved THEN EXCLUDED.contact_id
      ELSE COALESCE(EXCLUDED.contact_id, c.contact_id) END
  RETURNING c.id INTO v_conversation;

  INSERT INTO public.whatsapp_messages (
    conversation_id, direction, author, kind, body, media, provider_id,
    reply_to_provider_id, status, sent_at
  )
  VALUES (
    v_conversation, 'in', 'client', p_kind, left(p_body, 4096), p_media,
    p_provider_id, p_reply_to_provider_id, 'received', v_sent
  )
  ON CONFLICT (provider_id) DO NOTHING
  RETURNING id INTO v_message;

  IF v_message IS NULL THEN
    -- Another delivery of the same message won the race between the check
    -- above and this insert: it is recorded, and counted by that one.
    SELECT m.id, m.conversation_id INTO v_message, v_conversation
      FROM public.whatsapp_messages m
     WHERE m.provider_id = p_provider_id;
    RETURN QUERY SELECT v_conversation, v_message, false;
    RETURN;
  END IF;

  UPDATE public.whatsapp_conversations c SET
    status = CASE WHEN v_answerable THEN 'open' ELSE c.status END,
    last_inbound_at = CASE
      WHEN v_answerable THEN GREATEST(c.last_inbound_at, v_sent)
      ELSE c.last_inbound_at END,
    last_message_at = GREATEST(c.last_message_at, v_sent),
    last_message_preview = CASE
      WHEN c.last_message_at IS NULL OR v_sent >= c.last_message_at THEN v_preview
      ELSE c.last_message_preview END,
    last_message_direction = CASE
      WHEN c.last_message_at IS NULL OR v_sent >= c.last_message_at THEN 'in'
      ELSE c.last_message_direction END,
    unread_count = c.unread_count + CASE WHEN v_answerable THEN 1 ELSE 0 END,
    unanswered_since = CASE
      WHEN v_answerable THEN LEAST(c.unanswered_since, v_sent)
      ELSE c.unanswered_since END,
    alerted_at = CASE
      WHEN v_answerable AND c.unanswered_since IS NULL THEN NULL
      ELSE c.alerted_at END,
    updated_at = now()
  WHERE c.id = v_conversation;

  RETURN QUERY SELECT v_conversation, v_message, true;
END
$$;

REVOKE EXECUTE ON FUNCTION public.record_whatsapp_inbound(text, text, text, text, jsonb, text, text, uuid, timestamptz, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_whatsapp_inbound(text, text, text, text, jsonb, text, text, uuid, timestamptz, text, boolean) TO service_role;

COMMIT;

-- ROLLBACK (the code that uses them gone first; every conversation and
-- message is lost with the tables, so export them first if they matter; the
-- bucket `whatsapp-media` is emptied and removed apart):
--
--   DROP FUNCTION IF EXISTS public.record_whatsapp_inbound(text, text, text, text, jsonb, text, text, uuid, timestamptz, text, boolean);
--   DROP TABLE IF EXISTS public.whatsapp_messages;
--   DROP TABLE IF EXISTS public.whatsapp_conversations;
