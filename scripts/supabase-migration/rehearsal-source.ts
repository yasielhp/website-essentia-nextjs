/**
 * The rehearsal's SOURCE: SQL that makes a throwaway PostgreSQL 15 look like
 * Insforge as far as the migration scripts care, plus the stand-in files for
 * the storage step. Nothing here is imported by a script that runs against a
 * real database; `rehearsal.sh` is its only caller.
 *
 *   bun scripts/supabase-migration/rehearsal-source.ts --work DIR
 *     writes DIR/source-admin.sql (run as the superuser: roles, default ACLs,
 *     extensions in `public`, auth schema, users), DIR/source-owner.sql (run as
 *     project_admin: the schema, its data and its ACLs), DIR/passwords.txt (mode
 *     0600: the users' plaintext passwords, fake and local), and the storage
 *     stand-in under DIR/storage/ (files, objects.json, buckets.json).
 *
 * What it reproduces from the facts read on the live source on 2026-12-02 (see
 * the plan, section 1): the roles anon, authenticated and project_admin
 * (LOGIN, BYPASSRLS, owner of everything in `public`), the default ACLs of
 * `public` exactly as default-acl.json lists them (for postgres AND for
 * project_admin), the extensions living in `public` and owned by postgres, the
 * 22 functions of the schema with their real signatures, SECURITY DEFINER flags
 * and ACLs (a NULL ACL for booking_slot, PUBLIC kept on the trigger helpers,
 * `authenticated` on get_user_role), RLS with policies that call auth.uid() and
 * get_user_role, tables with writes revoked from the browser roles and tables
 * left open on purpose, foreign keys to auth.users, exclusion constraints
 * (btree_gist and a plain range one), arrays, jsonb, enums, a domain, serial and
 * identity columns, a generated column, a column-level grant, circular foreign
 * keys, and rows that carry hostile text.
 *
 * What it can NOT reproduce, and says so: Insforge's real `auth.users` columns
 * (they are written here from the open-source InsForge schema as remembered:
 * password, email_verified, profile, metadata, is_anonymous...), the real table
 * count (about two dozen here, 38 there) and the real function bodies (only
 * the signatures, flags and ACLs are the real ones).
 */
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export interface SeedUser {
  id: string;
  email: string | null;
  password: string | null;
  /** "2a" or "2b": pgcrypto writes $2a$, Bun writes $2b$; both appear on real systems. */
  prefix: "2a" | "2b";
  cost: number;
  verified: boolean;
  anonymous: boolean;
  role: "admin" | "staff" | "client";
  note: string;
}

const uid = (n: number) =>
  `${n.toString(16).padStart(8, "0")}-aaaa-4aaa-8aaa-${n.toString(16).padStart(12, "0")}`;

/** Ten accounts of every shape the importer must cope with, and the anonymous one. */
export const SEED_USERS: SeedUser[] = [
  {
    id: uid(1),
    email: "admin@example.test",
    password: "Rehearsal-admin-01!",
    prefix: "2a",
    cost: 10,
    verified: true,
    anonymous: false,
    role: "admin",
    note: "plain, $2a$",
  },
  {
    id: uid(2),
    email: "staff1@example.test",
    password: "Rehearsal-staff-02!",
    prefix: "2b",
    cost: 10,
    verified: true,
    anonymous: false,
    role: "staff",
    note: "$2b$",
  },
  {
    id: uid(3),
    email: "staff2@example.test",
    password: "Rehearsal-staff-03!",
    prefix: "2a",
    cost: 10,
    verified: true,
    anonymous: false,
    role: "staff",
    note: "plain",
  },
  {
    id: uid(4),
    email: "staff3@example.test",
    password: "Rehearsal-staff-04!",
    prefix: "2a",
    cost: 10,
    verified: true,
    anonymous: false,
    role: "staff",
    note: "plain",
  },
  {
    id: uid(5),
    email: "Mixed.Case@Example.test",
    password: "Rehearsal-mixed-05!",
    prefix: "2a",
    cost: 10,
    verified: true,
    anonymous: false,
    role: "client",
    note: "uppercase address",
  },
  {
    id: uid(6),
    email: "unverified@example.test",
    password: "Rehearsal-unver-06!",
    prefix: "2b",
    cost: 10,
    verified: false,
    anonymous: false,
    role: "client",
    note: "address never verified",
  },
  {
    id: uid(7),
    email: "unicode@example.test",
    password: "contraseña-ñ-€-日本-07",
    prefix: "2a",
    cost: 10,
    verified: true,
    anonymous: false,
    role: "client",
    note: "non-ASCII password",
  },
  {
    id: uid(8),
    email: "punct@example.test",
    password: `p'a"s\\s$w0rd;--/*08*/`,
    prefix: "2b",
    cost: 10,
    verified: true,
    anonymous: false,
    role: "client",
    note: "quotes, backslash, comment markers",
  },
  {
    id: uid(9),
    email: "long72@example.test",
    password: "L".repeat(72),
    prefix: "2a",
    cost: 10,
    verified: true,
    anonymous: false,
    role: "client",
    note: "72-byte password (bcrypt's limit)",
  },
  {
    id: uid(10),
    email: "cost12@example.test",
    password: "Rehearsal-cost-10!",
    prefix: "2b",
    cost: 12,
    verified: true,
    anonymous: false,
    role: "client",
    note: "cost 12 hash",
  },
  {
    id: uid(11),
    email: null,
    password: null,
    prefix: "2a",
    cost: 10,
    verified: false,
    anonymous: true,
    role: "client",
    note: "anonymous user, referenced by one booking",
  },
];

/** A $2a$ or $2b$ bcrypt hash of the password (Bun writes $2b$; the other prefix is the same computation). */
export async function bcryptHash(
  password: string,
  prefix: "2a" | "2b",
  cost: number,
): Promise<string> {
  const h = await Bun.password.hash(password, { algorithm: "bcrypt", cost });
  return prefix === "2b" ? h : h.replace(/^\$2b\$/, "$2a$");
}

const lit = (v: string | null) =>
  v === null ? "NULL" : `'${v.replace(/'/g, "''")}'`;

/* ----------------------------------------------------------------- admin */

/** Run as the superuser of the source container. */
export function adminSql(
  users: SeedUser[],
  hashes: Map<string, string>,
): string {
  const rows = users
    .map((u, index) => {
      const profile = u.email
        ? JSON.stringify({ name: u.email.split("@")[0], note: u.note })
        : "{}";
      return `(${lit(u.id)}, ${lit(u.email)}, ${lit(hashes.get(u.id) ?? null)}, ${u.verified}, '2026-06-0${(index % 9) + 1} 10:00:00+00', ${lit(profile)}::jsonb, '{"locale":"es"}'::jsonb, ${u.role === "admin"}, ${u.anonymous})`;
    })
    .join(",\n  ");
  return `${adminSchemaSql()}
INSERT INTO auth.users (id, email, password, email_verified, created_at, profile, metadata, is_project_admin, is_anonymous) VALUES
  ${rows};
`;
}

/**
 * The default ACLs of schema public, as default-acl.json lists them. The real-data check
 * runs them AFTER loading the dump: a dump carries no REVOKE against default privileges,
 * so a source that had them before the load would hold more than the real one.
 */
export function defaultAclSql(): string {
  return `
-- the default ACLs of schema public, as default-acl.json lists them
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO project_admin;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO project_admin;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT SELECT, USAGE ON SEQUENCES TO anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO project_admin;
ALTER DEFAULT PRIVILEGES FOR ROLE project_admin IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE project_admin IN SCHEMA public GRANT SELECT, USAGE ON SEQUENCES TO anon, authenticated;
`;
}

/**
 * Roles, default ACLs, extensions, the `auth` schema and `auth.uid()`: everything
 * the source stand-in needs EXCEPT its users. `real-source.ts` adds the real ones.
 */
export function adminSchemaSql(opts: { defaultAcls?: boolean } = {}): string {
  return `
-- roles of Insforge
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE project_admin LOGIN PASSWORD 'rehearsal-project-admin' BYPASSRLS;

${opts.defaultAcls === false ? "" : defaultAclSql()}
-- the extensions live in public and belong to postgres (358 functions there on the real source)
CREATE EXTENSION btree_gist WITH SCHEMA public;
CREATE EXTENSION pgcrypto WITH SCHEMA public;

ALTER SCHEMA public OWNER TO project_admin;
GRANT USAGE ON SCHEMA public TO anon, authenticated;

-- an auth schema: the columns are the open-source InsForge ones, as remembered (UNVERIFIED on the live source)
CREATE SCHEMA auth;
GRANT USAGE ON SCHEMA auth TO project_admin, anon, authenticated;
CREATE TABLE auth.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text UNIQUE,
  password text,
  email_verified boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  profile jsonb DEFAULT '{}'::jsonb,
  metadata jsonb DEFAULT '{}'::jsonb,
  is_project_admin boolean NOT NULL DEFAULT false,
  is_anonymous boolean NOT NULL DEFAULT false
);
GRANT SELECT, REFERENCES ON auth.users TO project_admin;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, project_admin;
`;
}

/* ----------------------------------------------------------------- owner */

const STAFF = [uid(2), uid(3), uid(4)];
const ADMIN = uid(1);
const ANON_USER = uid(11);

/** Run as project_admin: the schema, its data, its policies and ACLs. */
export function ownerSql(): string {
  // Functions: real names, argument lists, SECURITY DEFINER flags; bodies are plausible, not the real ones.
  return `
SET check_function_bodies = off;

CREATE TYPE public.booking_status AS ENUM ('draft', 'pending', 'confirmed', 'completed', 'cancelled');
CREATE TYPE public.audience_kind AS ENUM ('everyone', 'segment');
CREATE DOMAIN public.lower_email AS text CHECK (VALUE = lower(VALUE));

-- 22 functions of the real schema -------------------------------------------------------
CREATE FUNCTION public.admin_set_user_password(p_user_id uuid, p_new_password text) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
  AS $f$ BEGIN UPDATE auth.users SET password = crypt(p_new_password, gen_salt('bf')) WHERE id = p_user_id; END $f$;
CREATE FUNCTION public.admin_update_user_email(p_user_id uuid, p_new_email text) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
  AS $f$ BEGIN UPDATE auth.users SET email = lower(p_new_email) WHERE id = p_user_id; END $f$;
CREATE FUNCTION public.admin_verify_email(p_email text) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
  AS $f$ BEGIN UPDATE auth.users SET email_verified = true WHERE lower(email) = lower(p_email); END $f$;

CREATE FUNCTION public.lowercase_email() RETURNS trigger LANGUAGE plpgsql
  AS $f$ BEGIN NEW.email := lower(NEW.email); RETURN NEW; END $f$;
CREATE FUNCTION public.update_blog_posts_updated_at() RETURNS trigger LANGUAGE plpgsql
  AS $f$ BEGIN NEW.updated_at := now(); RETURN NEW; END $f$;
CREATE FUNCTION public.update_memberships_updated_at() RETURNS trigger LANGUAGE plpgsql
  AS $f$ BEGIN NEW.updated_at := now(); RETURN NEW; END $f$;
CREATE FUNCTION public.assign_table_number() RETURNS trigger LANGUAGE plpgsql
  AS $f$ BEGIN
    IF NEW.table_number IS NULL THEN
      NEW.table_number := COALESCE((SELECT max(table_number) FROM public.race_registrations WHERE race_id = NEW.race_id), 0) + 1;
    END IF;
    RETURN NEW;
  END $f$;

-- no ACL at all on the source, as the real one
CREATE FUNCTION public.booking_slot(p_date date, p_time text, p_duration text) RETURNS tstzrange
  LANGUAGE sql IMMUTABLE
  AS $f$ SELECT tstzrange(
           timezone('Atlantic/Canary', p_date + p_time::time),
           timezone('Atlantic/Canary', p_date + p_time::time) + make_interval(mins => COALESCE(NULLIF(p_duration, '')::int, 60))) $f$;

CREATE FUNCTION public.get_user_role(user_id uuid) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
  AS $f$ SELECT role FROM public.profiles WHERE id = user_id $f$;
CREATE FUNCTION public.check_email_role(p_email text) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
  AS $f$ SELECT role FROM public.profiles WHERE lower(email) = lower(p_email) $f$;
CREATE FUNCTION public.profiles_guard_role() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
  AS $f$ BEGIN
    IF NEW.role IS DISTINCT FROM OLD.role AND COALESCE(public.get_user_role(auth.uid()), '') <> 'admin' THEN
      NEW.role := OLD.role;
    END IF;
    RETURN NEW;
  END $f$;
CREATE FUNCTION public.confirm_booking(p_booking_id uuid) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
  AS $f$ BEGIN UPDATE public.bookings SET status = 'confirmed' WHERE id = p_booking_id AND status = 'pending'; END $f$;
CREATE FUNCTION public.create_draft_booking(p_contact_id uuid, p_user_id uuid, p_service_id text, p_service_title text, p_duration text, p_first_name text, p_last_name text, p_email text, p_phone text) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
  AS $f$ DECLARE v uuid; BEGIN
    INSERT INTO public.bookings (contact_id, user_id, service_id, duration, status, first_name, last_name, email, phone)
    VALUES (p_contact_id, p_user_id, p_service_id, p_duration, 'draft', p_first_name, p_last_name, p_email, p_phone) RETURNING id INTO v;
    RETURN v;
  END $f$;
CREATE FUNCTION public.update_booking_datetime(p_booking_id uuid, p_date date, p_time text) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
  AS $f$ BEGIN UPDATE public.bookings SET date = p_date, time = p_time WHERE id = p_booking_id; END $f$;
CREATE FUNCTION public.update_booking_returning_previous(p_id uuid, p_payload jsonb) RETURNS jsonb
  LANGUAGE plpgsql
  AS $f$ DECLARE prev jsonb; BEGIN
    SELECT to_jsonb(b) INTO prev FROM public.bookings b WHERE id = p_id FOR UPDATE;
    UPDATE public.bookings SET status = COALESCE((p_payload->>'status')::public.booking_status, status) WHERE id = p_id;
    RETURN prev;
  END $f$;
CREATE FUNCTION public.promote_contact_to_client(p_contact_id uuid) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
  AS $f$ BEGIN UPDATE public.contacts SET is_client = true WHERE id = p_contact_id; END $f$;
CREATE FUNCTION public.record_campaign_event(p_provider_id text, p_event text, p_at timestamp with time zone, p_error text) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
  AS $f$ BEGIN
    -- pgcrypto lives in public on the source: this call finds it there and will not find it on the target
    PERFORM digest(p_provider_id, 'sha256');
    UPDATE public.campaign_recipients SET status = p_event, last_error = p_error WHERE provider_id = p_provider_id;
  END $f$;
CREATE FUNCTION public.register_for_education(p_session_id uuid, p_user_id uuid, p_contact_id uuid) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
  AS $f$ BEGIN RETURN gen_random_uuid(); END $f$;
CREATE FUNCTION public.register_for_race(p_race_id uuid, p_user_id uuid, p_contact_id uuid) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
  AS $f$ DECLARE v uuid; BEGIN
    INSERT INTO public.race_registrations (race_id, user_id, contact_id) VALUES (p_race_id, p_user_id, p_contact_id) RETURNING id INTO v;
    RETURN v;
  END $f$;
CREATE FUNCTION public.upsert_contact(p_email text, p_first_name text, p_last_name text, p_phone text, p_language text, p_gender text, p_newsletter boolean, p_whatsapp boolean, p_whatsapp_marketing boolean) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
  AS $f$ DECLARE v uuid; BEGIN
    INSERT INTO public.contacts (email, first_name, last_name, phone, preferred_language, gender, newsletter_subscribed)
    VALUES (lower(p_email), p_first_name, p_last_name, p_phone, COALESCE(p_language, 'en'), p_gender, COALESCE(p_newsletter, false))
    ON CONFLICT (email) DO UPDATE SET first_name = EXCLUDED.first_name, last_name = EXCLUDED.last_name
    RETURNING id INTO v;
    RETURN v;
  END $f$;
CREATE FUNCTION public.reserve_coupon(p_coupon_id uuid, p_booking_id uuid, p_email text, p_list_cents integer, p_discount_cents integer, p_final_cents integer) RETURNS text
  LANGUAGE plpgsql
  AS $f$ BEGIN
    -- a ";" and a role name project_admin inside a body must not cut or drop it
    INSERT INTO public.coupon_redemptions (coupon_id, booking_id, email, list_cents, discount_cents, final_cents)
    VALUES (p_coupon_id, p_booking_id, lower(p_email), p_list_cents, p_discount_cents, p_final_cents)
    ON CONFLICT (booking_id) DO UPDATE SET coupon_id = EXCLUDED.coupon_id;
    RETURN 'ok';
  END $f$;
CREATE FUNCTION public.release_coupon_use(p_booking_id uuid) RETURNS void
  LANGUAGE plpgsql
  AS $f$ BEGIN DELETE FROM public.coupon_redemptions WHERE booking_id = p_booking_id; END $f$;

-- tables -------------------------------------------------------------------------------
CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text,
  first_name text,
  last_name text,
  role text NOT NULL DEFAULT 'client' CHECK (role IN ('admin', 'staff', 'partner', 'client')),
  preferred_language text DEFAULT 'en',
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.profiles IS 'one row per account; the role is guarded by a trigger';
COMMENT ON COLUMN public.profiles.role IS 'admin | staff | partner | client; a note with ''quotes'' and a ; semicolon';

CREATE TABLE public.contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email public.lower_email UNIQUE,
  first_name text,
  last_name text,
  phone text,
  gender text,
  preferred_language text DEFAULT 'en',
  is_client boolean NOT NULL DEFAULT false,
  newsletter_subscribed boolean,
  newsletter_unsubscribed_at timestamptz,
  whatsapp_opted_in_at timestamptz,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  promoted_from_booking_id uuid,
  tags text[] NOT NULL DEFAULT '{}'::text[],
  notes jsonb,
  email_domain text GENERATED ALWAYS AS (split_part(email::text, '@', 2)) STORED,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.service_settings (
  id text PRIMARY KEY,
  title text NOT NULL,
  active boolean NOT NULL DEFAULT true
);
CREATE TABLE public.service_tiers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id text NOT NULL REFERENCES public.service_settings(id) ON DELETE CASCADE,
  label text NOT NULL,
  duration_minutes integer NOT NULL CHECK (duration_minutes > 0),
  price_eur numeric(10,2),
  centre_price_eur numeric(10,2),
  active boolean NOT NULL DEFAULT true,
  UNIQUE (service_id, label)
);
CREATE TABLE public.staff_tiers (
  staff_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  tier_id uuid NOT NULL REFERENCES public.service_tiers(id) ON DELETE CASCADE,
  PRIMARY KEY (staff_id, tier_id)
);

CREATE TABLE public.coupons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9_-]{3,32}$'),
  name text,
  discount_type text NOT NULL CHECK (discount_type IN ('percent', 'fixed')),
  discount_value integer NOT NULL CHECK (discount_value > 0),
  service_ids text[] NOT NULL DEFAULT '{}'::text[],
  tier_ids uuid[] NOT NULL DEFAULT '{}'::uuid[],
  starts_at timestamptz,
  ends_at timestamptz,
  max_redemptions integer,
  max_per_client integer NOT NULL DEFAULT 1,
  eligibility jsonb NOT NULL DEFAULT '{"kind":"everyone"}'::jsonb,
  active boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_by_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  contact_id uuid REFERENCES public.contacts(id) ON DELETE SET NULL,
  staff_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  partner_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  coupon_id uuid REFERENCES public.coupons(id) ON DELETE RESTRICT,
  tier_id uuid REFERENCES public.service_tiers(id) ON DELETE SET NULL,
  service_id text,
  date date,
  "time" text,
  duration text,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending', 'confirmed', 'completed', 'cancelled')),
  first_name text,
  last_name text,
  email text,
  phone text,
  price_eur numeric(10,2),
  amount_paid_eur numeric(10,2) NOT NULL DEFAULT 0,
  tags text[] NOT NULL DEFAULT '{}'::text[],
  extra jsonb,
  notes text,
  reminder_sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT bookings_no_overlap EXCLUDE USING gist (
    staff_id WITH =,
    public.booking_slot(date, "time", duration) WITH &&
  ) WHERE (status NOT IN ('draft', 'cancelled') AND staff_id IS NOT NULL AND date >= DATE '2026-11-24')
);
-- the circular reference: a contact says which booking made her a client
ALTER TABLE public.contacts
  ADD CONSTRAINT contacts_promoted_from_booking_id_fkey FOREIGN KEY (promoted_from_booking_id) REFERENCES public.bookings(id) ON DELETE SET NULL;
CREATE INDEX bookings_status_date_idx ON public.bookings (status, date) WHERE status <> 'cancelled';
CREATE INDEX bookings_tags_gin ON public.bookings USING gin (tags);
CREATE INDEX bookings_extra_gin ON public.bookings USING gin (extra jsonb_path_ops);

-- history of a booking: left open on purpose (no RLS, browser roles keep CRUD)
CREATE TABLE public.booking_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE,
  type text NOT NULL,
  channel text,
  payload jsonb,
  summary text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.coupon_redemptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  coupon_id uuid NOT NULL REFERENCES public.coupons(id) ON DELETE RESTRICT,
  booking_id uuid NOT NULL UNIQUE REFERENCES public.bookings(id) ON DELETE CASCADE,
  email text NOT NULL,
  list_cents integer NOT NULL,
  discount_cents integer NOT NULL CHECK (discount_cents > 0),
  final_cents integer NOT NULL CHECK (final_cents >= 100),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (list_cents = discount_cents + final_cents)
);

-- an identity column, and an exclusion constraint on a range with no btree_gist operator
CREATE TABLE public.promo_windows (
  id integer GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  enabled boolean NOT NULL DEFAULT false,
  coupon_code text,
  delay_seconds integer NOT NULL DEFAULT 6,
  starts_at timestamptz,
  ends_at timestamptz,
  content jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT promo_windows_no_overlap EXCLUDE USING gist (
    tstzrange(COALESCE(starts_at, '-infinity'::timestamptz), COALESCE(ends_at, 'infinity'::timestamptz), '[]') WITH &&
  ) WHERE (enabled)
);

CREATE TABLE public.campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  channel text NOT NULL DEFAULT 'email' CHECK (channel IN ('email', 'whatsapp')),
  kind text NOT NULL DEFAULT 'standard',
  audience_kind public.audience_kind NOT NULL DEFAULT 'everyone',
  audience jsonb NOT NULL DEFAULT '{}'::jsonb,
  content jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'draft',
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.campaign_recipients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id uuid NOT NULL REFERENCES public.campaigns(id) ON DELETE CASCADE,
  email text,
  phone text,
  cycle text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'queued',
  provider_id text,
  last_error text,
  CHECK (email IS NOT NULL OR phone IS NOT NULL)
);
CREATE UNIQUE INDEX campaign_recipients_email_uq ON public.campaign_recipients (campaign_id, email, cycle) WHERE email IS NOT NULL;
CREATE UNIQUE INDEX campaign_recipients_phone_uq ON public.campaign_recipients (campaign_id, phone, cycle) WHERE phone IS NOT NULL;

CREATE TABLE public.blog_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id uuid REFERENCES public.blog_categories(id) ON DELETE SET NULL,
  slug text NOT NULL UNIQUE,
  title text NOT NULL
);
CREATE TABLE public.blog_posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id uuid REFERENCES public.blog_categories(id) ON DELETE SET NULL,
  slug text NOT NULL UNIQUE,
  title text NOT NULL,
  status text NOT NULL DEFAULT 'draft',
  tags text[] NOT NULL DEFAULT '{}'::text[],
  body text,
  cover_image_url text,
  seo_og_image_url text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.app_settings (key text PRIMARY KEY, value jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.message_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL,
  channel text NOT NULL,
  locale text NOT NULL,
  subject text,
  doc jsonb,
  enabled boolean NOT NULL DEFAULT true,
  UNIQUE (key, channel, locale)
);
CREATE TABLE public.whatsapp_suppressed_phones (phone text PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now());

-- a serial column (sequence + default) on a table left open
CREATE TABLE public.memberships (
  id serial PRIMARY KEY,
  name text NOT NULL,
  price_eur numeric(10,2),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.races (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), title text NOT NULL, image_url text);
CREATE TABLE public.race_registrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  race_id uuid NOT NULL REFERENCES public.races(id) ON DELETE CASCADE,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  contact_id uuid REFERENCES public.contacts(id) ON DELETE SET NULL,
  table_number integer
);
CREATE TABLE public.auth_events (
  id bigserial PRIMARY KEY,
  user_id uuid,
  email text,
  event text NOT NULL,
  detail jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- triggers -----------------------------------------------------------------------------
CREATE TRIGGER contacts_lowercase_email BEFORE INSERT OR UPDATE ON public.contacts FOR EACH ROW EXECUTE FUNCTION public.lowercase_email();
CREATE TRIGGER profiles_lowercase_email BEFORE INSERT OR UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.lowercase_email();
CREATE TRIGGER profiles_guard_role BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.profiles_guard_role();
CREATE TRIGGER blog_posts_updated_at BEFORE UPDATE ON public.blog_posts FOR EACH ROW EXECUTE FUNCTION public.update_blog_posts_updated_at();
CREATE TRIGGER memberships_updated_at BEFORE UPDATE ON public.memberships FOR EACH ROW EXECUTE FUNCTION public.update_memberships_updated_at();
CREATE TRIGGER tr_assign_table_number BEFORE INSERT ON public.race_registrations FOR EACH ROW EXECUTE FUNCTION public.assign_table_number();

-- data -----------------------------------------------------------------------------------
INSERT INTO public.profiles (id, email, first_name, last_name, role, preferred_language)
SELECT id, lower(email), split_part(email, '@', 1), 'Rehearsal', CASE WHEN is_project_admin THEN 'admin' WHEN email LIKE 'staff%' THEN 'staff' ELSE 'client' END,
       CASE WHEN email LIKE '%1@%' THEN 'es' ELSE 'en' END
FROM auth.users WHERE email IS NOT NULL;

INSERT INTO public.service_settings VALUES ('manual', 'Manual therapies', true), ('facial', 'Facial therapies', true), ('iv', 'IV therapy', false);
INSERT INTO public.service_tiers (id, service_id, label, duration_minutes, price_eur, centre_price_eur, active)
SELECT ('00000000-0000-4000-8000-0000000000' || lpad(i::text, 2, '0'))::uuid, (ARRAY['manual', 'facial', 'iv'])[1 + i % 3],
       'Tier ' || i, 30 + 15 * (i % 4), 40 + i, 45 + i, i % 5 <> 0
FROM generate_series(1, 12) i;
INSERT INTO public.staff_tiers SELECT s, t.id FROM (VALUES ('${STAFF[0]}'::uuid), ('${STAFF[1]}'::uuid), ('${STAFF[2]}'::uuid)) v(s), public.service_tiers t;

INSERT INTO public.coupons (id, code, name, discount_type, discount_value, service_ids, tier_ids, ends_at, active, created_by) VALUES
  ('c0000000-0000-4000-8000-000000000001', 'BIENVENIDA10', 'Welcome; 10 % ''launch''', 'percent', 10, '{}', '{}', '2026-12-31 23:59:59.999+00', true, '${ADMIN}'),
  ('c0000000-0000-4000-8000-000000000002', 'NEWSLETTER10', E'News\\\\letter -- /* not a comment */', 'fixed', 1000, '{manual,facial}', '{}', NULL, true, '${ADMIN}'),
  ('c0000000-0000-4000-8000-000000000003', 'OLDONE', 'expired', 'percent', 5, '{}', '{00000000-0000-4000-8000-000000000001}', '2026-01-01 00:00:00+00', false, NULL);

INSERT INTO public.contacts (id, email, first_name, last_name, phone, gender, preferred_language, is_client, newsletter_subscribed, whatsapp_opted_in_at, user_id, tags, notes)
SELECT gen_random_uuid(), 'contact' || i || '@example.test', 'First' || i, 'Last' || i, '+3460000' || lpad(i::text, 4, '0'),
       CASE i % 3 WHEN 0 THEN 'f' WHEN 1 THEN 'm' ELSE NULL END, CASE WHEN i % 4 = 0 THEN 'es' ELSE 'en' END, i % 5 = 0,
       CASE WHEN i % 3 = 0 THEN true ELSE NULL END, CASE WHEN i % 2 = 0 THEN now() - (i || ' days')::interval ELSE NULL END,
       NULL, CASE WHEN i % 7 = 0 THEN ARRAY['vip', 'two words', 'quote"d', 'comma,tag', 'brace{x}'] ELSE '{}'::text[] END,
       CASE WHEN i % 2 = 0 THEN jsonb_build_object('n', i, 'nested', jsonb_build_object('a', jsonb_build_array(1, 2, 3), 'u', 'ñ€日本'), 'null', NULL) END
FROM generate_series(1, 250) i;

-- hostile text: statement separators, comments, dollar quotes, backslashes, newlines, psql meta-commands and the names the filter hunts for
INSERT INTO public.contacts (id, email, first_name, last_name, notes) VALUES
  ('d0000000-0000-4000-8000-000000000001', 'hostile1@example.test', $h$'; DROP TABLE public.bookings; --$h$, 'semi;colon', '{"k":"v ; -- /* */ $$ project_admin"}'),
  ('d0000000-0000-4000-8000-000000000002', 'hostile2@example.test', E'line one\\nline two', 'back\\slash\\\\double', NULL),
  ('d0000000-0000-4000-8000-000000000003', 'hostile3@example.test', 'ALTER DEFAULT PRIVILEGES FOR ROLE project_admin GRANT ALL ON TABLES TO anon;', 'GRANT ALL ON TABLE public.coupons TO anon;', NULL),
  ('d0000000-0000-4000-8000-000000000004', 'hostile4@example.test', 'CREATE FUNCTION public.admin_set_user_password(a uuid) RETURNS void AS $$ select 1 $$ LANGUAGE sql;', 'ALTER TABLE public.contacts OWNER TO project_admin;', NULL),
  ('d0000000-0000-4000-8000-000000000005', 'hostile5@example.test', 'it''s a "quote" and $1 and $tag$ and $$', '€ñ日本😀 tab	tab', NULL);
UPDATE public.contacts SET last_name = E'before\\n\\\\restrict abc123\\nmiddle\\n\\\\unrestrict abc123\\n\\\\.\\nafter\\n\\\\connect other\\n-- trailing comment\\n/* block */\\r\\nend'
  WHERE id = 'd0000000-0000-4000-8000-000000000002';
UPDATE public.contacts SET last_name = repeat('0123456789abcdef;--''$$', 5000) WHERE id = 'd0000000-0000-4000-8000-000000000005';

-- 300 bookings that never overlap on a professional's hour, spread over the three staff accounts
INSERT INTO public.bookings (id, user_id, contact_id, staff_id, tier_id, service_id, date, "time", duration, status, first_name, last_name, email, price_eur, amount_paid_eur, tags, extra, notes)
SELECT gen_random_uuid(),
       CASE WHEN i % 6 = 0 THEN (SELECT id FROM auth.users WHERE email = 'staff1@example.test') END,
       (SELECT id FROM public.contacts WHERE email = 'contact' || (1 + i % 250) || '@example.test'),
       (ARRAY['${STAFF[0]}', '${STAFF[1]}', '${STAFF[2]}'])[1 + i % 3]::uuid,
       ('00000000-0000-4000-8000-0000000000' || lpad((1 + i % 12)::text, 2, '0'))::uuid,
       (ARRAY['manual', 'facial', 'iv'])[1 + i % 3],
       DATE '2026-12-01' + (i / 8), lpad((8 + (i % 8))::text, 2, '0') || ':00', '60',
       (ARRAY['pending', 'confirmed', 'confirmed', 'completed', 'cancelled'])[1 + i % 5],
       'Client' || i, 'Booking', 'booking' || i || '@example.test', 50 + i % 40, CASE WHEN i % 5 = 1 THEN 50 + i % 40 ELSE 0 END,
       CASE WHEN i % 10 = 0 THEN ARRAY['first', 'paid online'] ELSE '{}'::text[] END,
       CASE WHEN i % 4 = 0 THEN jsonb_build_object('src', 'web', 'n', i) END,
       CASE WHEN i % 25 = 0 THEN 'note with ; and -- and $$ and \\ backslash' END
FROM generate_series(1, 300) i;
-- an old overlapping pair, before the constraint's date (as the real data has one)
INSERT INTO public.bookings (id, staff_id, service_id, date, "time", duration, status, first_name, email)
VALUES ('b0000000-0000-4000-8000-000000000001', '${STAFF[0]}', 'manual', '2026-09-23', '10:00', '60', 'confirmed', 'Old', 'old1@example.test'),
       ('b0000000-0000-4000-8000-000000000002', '${STAFF[0]}', 'manual', '2026-09-23', '10:30', '60', 'confirmed', 'Old', 'old2@example.test');
-- the anonymous user owns a booking
INSERT INTO public.bookings (id, created_by_user_id, user_id, contact_id, service_id, date, "time", duration, status, first_name, email)
VALUES ('b0000000-0000-4000-8000-000000000003', '${ANON_USER}', '${ANON_USER}', NULL, 'facial', '2026-12-20', '09:00', '60', 'pending', 'Anon', 'anon@example.test');
-- cross references both ways
UPDATE public.contacts c SET promoted_from_booking_id = b.id
  FROM (SELECT DISTINCT ON (contact_id) contact_id, id FROM public.bookings WHERE contact_id IS NOT NULL ORDER BY contact_id, created_at) b
  WHERE c.id = b.contact_id AND c.is_client;

INSERT INTO public.booking_events (booking_id, type, channel, payload, summary)
SELECT id, (ARRAY['created', 'payment/checkout', 'payment/paid', 'email/sent'])[1 + i % 4], (ARRAY['system', 'web', 'email'])[1 + i % 3],
       jsonb_build_object('i', i, 'orderId', 'ORD' || i), 'event ' || i
FROM (SELECT id, row_number() OVER () AS i FROM public.bookings LIMIT 400) q;
INSERT INTO public.booking_events (booking_id, type, payload, summary)
  SELECT id, 'created', '{}', 'second' FROM public.bookings LIMIT 100;

SELECT public.reserve_coupon('c0000000-0000-4000-8000-000000000001', id, email, 5000, 500, 4500) FROM public.bookings WHERE status = 'pending' LIMIT 3;
UPDATE public.bookings SET coupon_id = 'c0000000-0000-4000-8000-000000000001' WHERE id IN (SELECT booking_id FROM public.coupon_redemptions);

INSERT INTO public.promo_windows (name, enabled, coupon_code, starts_at, ends_at, content) VALUES
  ('Bienvenida · apertura', true, 'BIENVENIDA10', '2026-11-30 00:00:00+00', '2026-12-15 23:59:59.999+00', '{"es":{"title":"10 %"},"en":{"title":"10 % off"}}'),
  ('Navidad', true, 'NEWSLETTER10', '2026-12-16 00:00:00+00', '2026-12-31 23:59:59.999+00', '{"es":{"title":"Navidad"}}'),
  ('Año nuevo', false, 'BIENVENIDA10', '2026-12-01 00:00:00+00', '2026-12-31 23:59:59.999+00', '{}');

INSERT INTO public.campaigns (name, channel, kind, audience_kind, audience, content, created_by)
SELECT 'Campaign ' || i, CASE WHEN i % 2 = 0 THEN 'whatsapp' ELSE 'email' END, 'standard', 'everyone', '{"language":"any"}', '{"es":{"subject":"Hola"},"en":{"subject":"Hi"}}', '${ADMIN}'
FROM generate_series(1, 5) i;
INSERT INTO public.campaign_recipients (campaign_id, email, phone, cycle, status)
SELECT (SELECT id FROM public.campaigns ORDER BY name LIMIT 1), 'recipient' || i || '@example.test', NULL, '', 'sent' FROM generate_series(1, 300) i;

INSERT INTO public.blog_categories (id, parent_id, slug, title) VALUES
  ('ca000000-0000-4000-8000-000000000001', NULL, 'news', 'News'),
  ('ca000000-0000-4000-8000-000000000002', 'ca000000-0000-4000-8000-000000000001', 'news-es', 'Noticias');
INSERT INTO public.blog_posts (slug, title, status, tags, body, cover_image_url, seo_og_image_url, category_id)
SELECT 'post-' || i, 'Post ' || i, CASE WHEN i % 3 = 0 THEN 'draft' ELSE 'published' END, ARRAY['health', 'manual'], 'Body ' || i || ' mentions project_admin; but it is only text.',
       CASE WHEN i = 1 THEN 'https://abc123.eu-central.insforge.app/api/storage/buckets/blog/objects/covers%2F1779348403877-the-healing-power-of-manual-therapies.webp' END,
       CASE WHEN i = 1 THEN 'https://abc123.eu-central.insforge.app/api/storage/buckets/blog/objects/covers%2F1779348403877-the-healing-power-of-manual-therapies.webp' END,
       'ca000000-0000-4000-8000-000000000001'
FROM generate_series(1, 12) i;

INSERT INTO public.app_settings VALUES ('payments', '{"onlineDiscountPercent":5}'), ('banner', '{"enabled":false}');
INSERT INTO public.message_templates (key, channel, locale, subject, doc) VALUES ('booking_confirmed', 'email', 'es', 'Reserva confirmada', '{"type":"doc","content":[]}'), ('booking_confirmed', 'email', 'en', 'Booking confirmed', NULL);
INSERT INTO public.whatsapp_suppressed_phones (phone) VALUES ('+34600000001'), ('+34600000002');
INSERT INTO public.memberships (name, price_eur) VALUES ('Gold', 99), ('Silver', 59);
INSERT INTO public.races (id, title) VALUES ('ba000000-0000-4000-8000-000000000001', 'Race 1');
INSERT INTO public.race_registrations (race_id, user_id) VALUES ('ba000000-0000-4000-8000-000000000001', '${STAFF[0]}'), ('ba000000-0000-4000-8000-000000000001', '${STAFF[1]}');
INSERT INTO public.auth_events (user_id, email, event, detail)
SELECT '${ADMIN}', 'admin@example.test', 'sign_in', jsonb_build_object('i', i) FROM generate_series(1, 50) i;

-- RLS and policies (texts as the real ones are: auth.uid(), get_user_role, EXISTS over profiles)
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY "profiles read own" ON public.profiles FOR SELECT TO authenticated USING (id = auth.uid());
CREATE POLICY "admin full profiles" ON public.profiles FOR ALL TO authenticated USING (get_user_role(auth.uid()) = 'admin');
ALTER TABLE public.contacts ENABLE ROW LEVEL SECURITY;
CREATE POLICY "staff read contacts" ON public.contacts FOR SELECT TO authenticated USING (get_user_role(auth.uid()) = ANY (ARRAY['admin'::text, 'staff'::text]));
ALTER TABLE public.bookings ENABLE ROW LEVEL SECURITY;
CREATE POLICY admin_select_all_bookings ON public.bookings FOR SELECT TO authenticated USING (get_user_role(auth.uid()) = ANY (ARRAY['admin'::text, 'staff'::text]));
CREATE POLICY partners_read_own_bookings ON public.bookings FOR SELECT TO authenticated USING (partner_id = auth.uid());
CREATE POLICY users_read_own_bookings ON public.bookings FOR SELECT TO authenticated USING (user_id = auth.uid());
ALTER TABLE public.blog_posts ENABLE ROW LEVEL SECURITY;
CREATE POLICY "public read published posts" ON public.blog_posts FOR SELECT TO public USING (status = 'published'::text);
CREATE POLICY "admin full posts" ON public.blog_posts FOR ALL TO public
  USING (EXISTS (SELECT 1 FROM profiles WHERE profiles.id = auth.uid() AND profiles.role = ANY (ARRAY['admin'::text, 'staff'::text])));
ALTER TABLE public.blog_categories ENABLE ROW LEVEL SECURITY;
CREATE POLICY "public read categories" ON public.blog_categories FOR SELECT TO public USING (true);
ALTER TABLE public.service_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "everybody reads active services" ON public.service_settings FOR SELECT TO anon, authenticated USING (active);
ALTER TABLE public.service_tiers ENABLE ROW LEVEL SECURITY;
CREATE POLICY "everybody reads active tiers" ON public.service_tiers FOR SELECT TO anon, authenticated USING (active);
ALTER TABLE public.staff_tiers ENABLE ROW LEVEL SECURITY;
-- RLS on with NO policy: the closed internal tables
ALTER TABLE public.coupons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coupon_redemptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.promo_windows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.campaign_recipients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_suppressed_phones ENABLE ROW LEVEL SECURITY;
-- booking_events, memberships, races, race_registrations and auth_events are left open on purpose

-- ACLs of the tables: writes revoked from the browser roles where the repository did it ---------
REVOKE INSERT, UPDATE, DELETE ON public.bookings, public.coupons, public.coupon_redemptions, public.promo_windows,
  public.campaigns, public.campaign_recipients, public.app_settings, public.message_templates,
  public.whatsapp_suppressed_phones, public.service_tiers, public.service_settings, public.staff_tiers
  FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE ON public.profiles FROM anon, authenticated;
GRANT UPDATE (first_name, last_name) ON public.profiles TO authenticated;
-- one table loses a privilege the sequence default gave away
REVOKE USAGE ON SEQUENCE public.memberships_id_seq FROM anon;

-- ACLs of the functions: exactly the ones the live catalog showed ------------------------------
REVOKE ALL ON FUNCTION public.admin_set_user_password(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_update_user_email(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_verify_email(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.check_email_role(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.confirm_booking(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_draft_booking(uuid, uuid, text, text, text, text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_user_role(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_user_role(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.profiles_guard_role() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.promote_contact_to_client(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.record_campaign_event(text, text, timestamp with time zone, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.register_for_education(uuid, uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.register_for_race(uuid, uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.release_coupon_use(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.reserve_coupon(uuid, uuid, text, integer, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.update_booking_datetime(uuid, date, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.update_booking_returning_previous(uuid, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.upsert_contact(text, text, text, text, text, text, boolean, boolean, boolean) FROM PUBLIC;
-- the four trigger helpers keep PUBLIC's EXECUTE, written explicitly
GRANT ALL ON FUNCTION public.assign_table_number() TO PUBLIC;
GRANT ALL ON FUNCTION public.lowercase_email() TO PUBLIC;
GRANT ALL ON FUNCTION public.update_blog_posts_updated_at() TO PUBLIC;
GRANT ALL ON FUNCTION public.update_memberships_updated_at() TO PUBLIC;
-- booking_slot: no ACL statement at all (a NULL proacl)


`;
}

/* --------------------------------------------------------------- storage */

export interface StandIn {
  bucket: string;
  key: string;
  size: number;
  mime_type: string;
}

/** Ten small files in the shapes of the real objects (blog cover, events images, consent signatures). */
export function storageStandIn(): {
  objects: StandIn[];
  buckets: { name: string; public: boolean }[];
} {
  const png = "image/png";
  const webp = "image/webp";
  const objects: StandIn[] = [
    {
      bucket: "blog",
      key: "covers/1779348403877-the-healing-power-of-manual-therapies.webp",
      size: 4339,
      mime_type: webp,
    },
    {
      bucket: "campaigns",
      key: "2026-12/banner.png",
      size: 2048,
      mime_type: png,
    },
    {
      bucket: "events",
      key: "education/1778774452157-education-programs.webp",
      size: 6889,
      mime_type: webp,
    },
    {
      bucket: "events",
      key: "education/1779348358172-the-healing-power.webp",
      size: 4374,
      mime_type: webp,
    },
    {
      bucket: "events",
      key: "races/1778771876969-example.webp",
      size: 11858,
      mime_type: webp,
    },
    {
      bucket: "events",
      key: "races/1779348348045-weird name (1) +x.webp",
      size: 4374,
      mime_type: webp,
    },
    {
      bucket: "consents",
      key: `${uid(5)}/1795380315507.png`,
      size: 4522,
      mime_type: png,
    },
    {
      bucket: "consents",
      key: `${uid(6)}/1793741747168.png`,
      size: 1627,
      mime_type: png,
    },
    {
      bucket: "consents",
      key: `${uid(7)}/1793696676041.png`,
      size: 2247,
      mime_type: png,
    },
    {
      bucket: "consents",
      key: `${uid(7)}/1793697456570.png`,
      size: 2037,
      mime_type: png,
    },
  ];
  return {
    objects,
    buckets: [
      { name: "blog", public: true },
      { name: "campaigns", public: true },
      { name: "events", public: true },
      { name: "consents", public: false },
    ],
  };
}

function write600(path: string, data: string | Uint8Array) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data, { mode: 0o600 });
  chmodSync(path, 0o600);
}

/** Writes everything the rehearsal needs under `work`. Returns the user count. */
export async function writeRehearsalSource(work: string): Promise<number> {
  const hashes = new Map<string, string>();
  const lines: string[] = [];
  for (const u of SEED_USERS) {
    if (u.password) {
      hashes.set(u.id, await bcryptHash(u.password, u.prefix, u.cost));
      lines.push(`${u.id}\t${u.email}\t${u.password}\t${u.note}`);
    } else {
      lines.push(`${u.id}\t(none)\t(no password)\t${u.note}`);
    }
  }
  write600(join(work, "source-admin.sql"), adminSql(SEED_USERS, hashes));
  write600(join(work, "source-owner.sql"), ownerSql());
  write600(join(work, "passwords.txt"), lines.join("\n") + "\n");
  const { objects, buckets } = storageStandIn();
  for (const o of objects) {
    // a recognisable header, then bytes that are different for every file
    const body = new Uint8Array(o.size);
    const seed = Buffer.from(`${o.bucket}/${o.key}`);
    for (let i = 0; i < body.length; i++)
      body[i] = (seed[i % seed.length] + i * 31) & 255;
    write600(join(work, "storage", o.bucket, o.key), body);
  }
  write600(
    join(work, "storage", "objects.json"),
    JSON.stringify({ rows: objects }),
  );
  write600(
    join(work, "storage", "buckets.json"),
    JSON.stringify({ rows: buckets }),
  );
  return SEED_USERS.length;
}

if (import.meta.main) {
  const i = process.argv.indexOf("--work");
  const work = i === -1 ? "" : (process.argv[i + 1] ?? "");
  if (!work) {
    console.error("usage: rehearsal-source.ts --work DIR");
    process.exit(2);
  }
  const n = await writeRehearsalSource(work);
  console.log(
    `source stand-in written under ${work}: ${n} users, ${storageStandIn().objects.length} files`,
  );
}
