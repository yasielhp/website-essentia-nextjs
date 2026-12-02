/**
 * Test-only: a small synthetic copy of the hazards of the real `public` schema,
 * and a hand-written imitation of what `pg_dump` 17 would emit for it.
 *
 * Hazards present on purpose: an exclusion constraint on a tstzrange
 * (promo_windows_no_overlap) and one mixing a uuid and a range through
 * btree_gist (bookings_no_overlap), an array column, an enum, a serial
 * sequence, a trigger, a SECURITY DEFINER function revoked from
 * PUBLIC/anon/authenticated (reserve_coupon, release_coupon_use), one that
 * relies on the implicit PUBLIC EXECUTE because a policy calls it
 * (get_user_role), the three admin_* functions to be dropped, tables with RLS
 * on, no policy and writes revoked (coupons) or with a policy (bookings), and a
 * table left open on purpose (newsletter_open).
 *
 * The dump text is an IMITATION written by hand: nothing here ran pg_dump (no
 * pg client, Docker is not running). It follows pg_dump 17's layout (header
 * SETs, psql `\restrict` lines, CREATE SCHEMA public, `ALTER ... OWNER TO`,
 * separate sequence statements, constraints after the data, REVOKE/GRANT per
 * grantee, ALTER DEFAULT PRIVILEGES last). If the real pg_dump spells an ACL
 * differently, the filter's tests here would not show it.
 */
import { USER_A, USER_B } from "./test-helpers";

const STAFF = USER_A;

export const TYPES_AND_FUNCTIONS_SQL = `
CREATE TYPE public.booking_status AS ENUM ('pending', 'confirmed', 'cancelled');

CREATE FUNCTION public.get_user_role(p_user uuid) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $function$ SELECT 'admin'::text WHERE p_user IS NOT NULL $function$;

-- no ACL at all on the source (as the real booking_slot): PUBLIC may execute it
CREATE FUNCTION public.booking_slot(p_date date, p_time text, p_duration text) RETURNS tstzrange
    LANGUAGE sql IMMUTABLE
    AS $function$ SELECT tstzrange(p_date::timestamptz, p_date::timestamptz + interval '1 hour') $function$;

CREATE FUNCTION public.reserve_coupon(p_booking uuid, p_cents integer) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_catalog'
    AS $function$
BEGIN
  -- a semicolon; and a role name project_admin inside a body must not matter
  RETURN 'ok;' || p_cents::text;
END
$function$;

CREATE FUNCTION public.release_coupon_use(p_booking uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_catalog'
    AS $function$ BEGIN PERFORM 1; END $function$;

CREATE FUNCTION public.touch_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$ BEGIN NEW.updated_at := now(); RETURN NEW; END $$;

CREATE FUNCTION public.admin_set_user_password(p_user_id uuid, p_new_password text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    AS $function$ BEGIN UPDATE auth.users SET email = email WHERE id = p_user_id; END $function$;

CREATE FUNCTION public.admin_update_user_email(p_user_id uuid, p_new_email text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    AS $function$ BEGIN UPDATE auth.users SET email = p_new_email WHERE id = p_user_id; END $function$;

CREATE FUNCTION public.admin_verify_email(p_email text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    AS $function$ BEGIN UPDATE auth.users SET email = email WHERE email = p_email; END $function$;
`;

/** Tables in the form pg_dump writes them: serial columns as plain integers, sequences apart. */
export const TABLES_SQL = `
CREATE TABLE public.coupons (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code text NOT NULL,
    name text,
    created_by uuid
);

CREATE TABLE public.bookings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    staff_id uuid,
    slot tstzrange NOT NULL,
    tags text[] DEFAULT '{}'::text[] NOT NULL,
    status public.booking_status DEFAULT 'pending'::public.booking_status NOT NULL,
    created_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.promo_windows (
    id integer NOT NULL,
    name text NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    starts_at timestamp with time zone,
    ends_at timestamp with time zone
);

CREATE SEQUENCE public.promo_windows_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.promo_windows_id_seq OWNED BY public.promo_windows.id;
ALTER TABLE ONLY public.promo_windows ALTER COLUMN id SET DEFAULT nextval('public.promo_windows_id_seq'::regclass);

CREATE TABLE public.newsletter_open (
    id integer NOT NULL,
    email text NOT NULL
);

CREATE SEQUENCE public.newsletter_open_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.newsletter_open_id_seq OWNED BY public.newsletter_open.id;
ALTER TABLE ONLY public.newsletter_open ALTER COLUMN id SET DEFAULT nextval('public.newsletter_open_id_seq'::regclass);
`;

/** Rows; the INSERTs are as pg_dump --rows-per-insert writes them, with a ";" and quotes inside a value. */
export const DATA_SQL = `
INSERT INTO public.coupons (id, code, name, created_by) VALUES
	('aaaaaaaa-0000-4000-8000-000000000001', 'BIENVENIDA10', 'Welcome; 10 % ''launch''', '${USER_A}'),
	('aaaaaaaa-0000-4000-8000-000000000002', 'NEWSLETTER10', E'News\\\\letter', NULL);

INSERT INTO public.bookings (id, staff_id, slot, tags, status, created_by, updated_at) VALUES
	('bbbbbbbb-0000-4000-8000-000000000001', '${STAFF}', '["2026-12-01 10:00:00+00","2026-12-01 11:00:00+00")', '{manual,"two words"}', 'confirmed', '${USER_B}', '2026-11-30 09:00:00+00'),
	('bbbbbbbb-0000-4000-8000-000000000002', '${STAFF}', '["2026-12-01 11:00:00+00","2026-12-01 12:00:00+00")', '{}', 'pending', NULL, '2026-11-30 09:30:00+00');

INSERT INTO public.promo_windows (id, name, enabled, starts_at, ends_at) VALUES
	(1, 'Bienvenida', true, '2026-11-30 00:00:00+00', '2026-12-15 23:59:59.999+00'),
	(2, 'Navidad', true, '2026-12-16 00:00:00+00', '2026-12-31 23:59:59.999+00');

INSERT INTO public.newsletter_open (id, email) VALUES (1, 'open@example.test');

SELECT pg_catalog.setval('public.promo_windows_id_seq', 2, true);
SELECT pg_catalog.setval('public.newsletter_open_id_seq', 1, true);
`;

/** The constraints, indexes, trigger, policies and RLS flags, as pg_dump writes them after the data. */
export const CONSTRAINTS_SQL = `
ALTER TABLE ONLY public.coupons ADD CONSTRAINT coupons_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.coupons ADD CONSTRAINT coupons_code_key UNIQUE (code);
ALTER TABLE ONLY public.bookings ADD CONSTRAINT bookings_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.bookings
    ADD CONSTRAINT bookings_no_overlap EXCLUDE USING gist (staff_id WITH =, slot WITH &&) WHERE ((status <> 'cancelled'::public.booking_status));
ALTER TABLE ONLY public.promo_windows ADD CONSTRAINT promo_windows_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.promo_windows
    ADD CONSTRAINT promo_windows_no_overlap EXCLUDE USING gist (tstzrange(COALESCE(starts_at, '-infinity'::timestamp with time zone), COALESCE(ends_at, 'infinity'::timestamp with time zone), '[]'::text) WITH &&) WHERE (enabled);
ALTER TABLE ONLY public.newsletter_open ADD CONSTRAINT newsletter_open_pkey PRIMARY KEY (id);
CREATE INDEX bookings_status_idx ON public.bookings USING btree (status);
CREATE TRIGGER bookings_touch BEFORE UPDATE ON public.bookings FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();
ALTER TABLE ONLY public.coupons ADD CONSTRAINT coupons_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE ONLY public.bookings ADD CONSTRAINT bookings_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES auth.users(id);
ALTER TABLE ONLY public.bookings ADD CONSTRAINT bookings_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id);
CREATE POLICY bookings_read ON public.bookings FOR SELECT TO authenticated USING (((public.get_user_role(auth.uid()) = 'admin'::text) OR (created_by = auth.uid())));
ALTER TABLE public.bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coupons ENABLE ROW LEVEL SECURITY;
`;

/** The same ACL as the dump has, run on the source as project_admin to make it. */
export const SOURCE_ACL_SQL = `
REVOKE INSERT, UPDATE, DELETE ON public.bookings FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.coupons FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.promo_windows FROM anon, authenticated;
-- as the real one: no PUBLIC, an explicit grant to authenticated (the policies call it as that role)
REVOKE EXECUTE ON FUNCTION public.get_user_role(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_user_role(uuid) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.reserve_coupon(uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.release_coupon_use(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.admin_set_user_password(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.admin_update_user_email(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.admin_verify_email(text) FROM PUBLIC, anon, authenticated;
`;

/** The source: everything above executed as project_admin (the owner and the service key's role). */
export const SOURCE_OBJECTS_SQL = `
GRANT USAGE ON SCHEMA auth TO project_admin;
GRANT SELECT, REFERENCES ON auth.users TO project_admin;
SET ROLE project_admin;
${TYPES_AND_FUNCTIONS_SQL}
${TABLES_SQL}
${DATA_SQL}
${CONSTRAINTS_SQL}
${SOURCE_ACL_SQL}
RESET ROLE;
`;

const owners = (kind: string, names: string[]) =>
  names.map((n) => `ALTER ${kind} ${n} OWNER TO project_admin;`).join("\n");

const FN_ACL = (sig: string) => `
REVOKE ALL ON FUNCTION ${sig} FROM PUBLIC;
REVOKE ALL ON FUNCTION ${sig} FROM project_admin;
GRANT ALL ON FUNCTION ${sig} TO project_admin;`;

export const DUMP_HEADER = `--
-- PostgreSQL database dump
--

\\restrict Zk3Qh8vWm1

-- Dumped from database version 15.18
-- Dumped by pg_dump version 17.6

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: public; Type: SCHEMA; Schema: -; Owner: pg_database_owner
--

CREATE SCHEMA public;
ALTER SCHEMA public OWNER TO pg_database_owner;
COMMENT ON SCHEMA public IS 'standard public schema';

SET default_tablespace = '';
SET default_table_access_method = heap;
`;

export const DUMP_ACL = `
--
-- Name: FUNCTION admin_set_user_password; Type: ACL; Schema: public; Owner: project_admin
--
${FN_ACL("public.get_user_role(p_user uuid)")}
GRANT ALL ON FUNCTION public.get_user_role(p_user uuid) TO authenticated;
${FN_ACL("public.admin_set_user_password(p_user_id uuid, p_new_password text)")}
${FN_ACL("public.admin_update_user_email(p_user_id uuid, p_new_email text)")}
${FN_ACL("public.admin_verify_email(p_email text)")}
${FN_ACL("public.reserve_coupon(p_booking uuid, p_cents integer)")}
${FN_ACL("public.release_coupon_use(p_booking uuid)")}
GRANT SELECT ON TABLE public.coupons TO anon;
GRANT SELECT ON TABLE public.coupons TO authenticated;
GRANT SELECT ON TABLE public.bookings TO anon;
GRANT SELECT ON TABLE public.bookings TO authenticated;
GRANT SELECT ON TABLE public.promo_windows TO anon;
GRANT SELECT ON TABLE public.promo_windows TO authenticated;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.newsletter_open TO anon;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.newsletter_open TO authenticated;

ALTER DEFAULT PRIVILEGES FOR ROLE project_admin IN SCHEMA public GRANT SELECT,INSERT,DELETE,UPDATE ON TABLES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE project_admin IN SCHEMA public GRANT SELECT,INSERT,DELETE,UPDATE ON TABLES TO authenticated;

\\unrestrict Zk3Qh8vWm1
`;

export const FAKE_DUMP = `${DUMP_HEADER}
${TYPES_AND_FUNCTIONS_SQL}
${owners("TYPE", ["public.booking_status"])}
${owners("FUNCTION", [
  "public.get_user_role(p_user uuid)",
  "public.reserve_coupon(p_booking uuid, p_cents integer)",
  "public.release_coupon_use(p_booking uuid)",
  "public.touch_updated_at()",
  "public.booking_slot(p_date date, p_time text, p_duration text)",
  "public.admin_set_user_password(p_user_id uuid, p_new_password text)",
  "public.admin_update_user_email(p_user_id uuid, p_new_email text)",
  "public.admin_verify_email(p_email text)",
])}
${TABLES_SQL}
${owners("TABLE", ["public.coupons", "public.bookings", "public.promo_windows", "public.newsletter_open"])}
${owners("SEQUENCE", ["public.promo_windows_id_seq", "public.newsletter_open_id_seq"])}
${DATA_SQL}
${CONSTRAINTS_SQL}
${DUMP_ACL}`;
