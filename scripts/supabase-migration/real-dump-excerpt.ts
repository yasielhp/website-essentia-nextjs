/**
 * An EXCERPT of a real `pg_dump` 17.6 of a PostgreSQL 15.20 server, taken on
 * 2026-12-02 by rehearsal.sh (the command of restore.ts's header: --schema=public
 * --no-owner --inserts --rows-per-insert=200) from the rehearsal's stand-in
 * source. Only non-INSERT blocks, whole and untouched, with synthetic names: the
 * point is to pin how a real pg_dump SPELLS what the filter must judge (the
 * hand-written FAKE_DUMP of synthetic-schema.ts is an imitation and was wrong in
 * places: it wrote OWNER lines and `REVOKE ... FROM project_admin` that the real
 * one does not, and none of the `pg_attver` options it does write).
 */
export const REAL_DUMP_EXCERPT = `--
-- PostgreSQL database dump
--

\\restrict e0NnSHaBBmiFZvZ0f62lfe0YQny9WVA9dZHkuXMxsp0Yfmb97zN7TgfbXbaF1BQ

-- Dumped from database version 15.20 (Debian 15.20-1.pgdg13+1)
-- Dumped by pg_dump version 17.6 (Debian 17.6-2.pgdg13+1)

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
-- Name: public; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA public;


--
-- Name: SCHEMA public; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON SCHEMA public IS 'standard public schema';


--
-- Name: booking_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.booking_status AS ENUM (
    'draft',
    'pending',
    'confirmed',
    'completed',
    'cancelled'
);


--
-- Name: lower_email; Type: DOMAIN; Schema: public; Owner: -
--

CREATE DOMAIN public.lower_email AS text
	CONSTRAINT lower_email_check CHECK ((VALUE = lower(VALUE)));


--
-- Name: admin_set_user_password(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_set_user_password(p_user_id uuid, p_new_password text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$ BEGIN UPDATE auth.users SET password = crypt(p_new_password, gen_salt('bf')) WHERE id = p_user_id; END $$;


--
-- Name: booking_slot(date, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.booking_slot(p_date date, p_time text, p_duration text) RETURNS tstzrange
    LANGUAGE sql IMMUTABLE
    AS $$ SELECT tstzrange(
           timezone('Atlantic/Canary', p_date + p_time::time),
           timezone('Atlantic/Canary', p_date + p_time::time) + make_interval(mins => COALESCE(NULLIF(p_duration, '')::int, 60))) $$;


--
-- Name: get_user_role(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_user_role(user_id uuid) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$ SELECT role FROM public.profiles WHERE id = user_id $$;


--
-- Name: memberships_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.memberships_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: memberships_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.memberships_id_seq OWNED BY public.memberships.id;


--
-- Name: profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.profiles (
    id uuid NOT NULL,
    email text,
    first_name text,
    last_name text,
    role text DEFAULT 'client'::text NOT NULL,
    preferred_language text DEFAULT 'en'::text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT profiles_role_check CHECK ((role = ANY (ARRAY['admin'::text, 'staff'::text, 'partner'::text, 'client'::text])))
);
ALTER TABLE ONLY public.profiles ALTER COLUMN id SET (pg_attver=32802672);
ALTER TABLE ONLY public.profiles ALTER COLUMN email SET (pg_attver=32802672);
ALTER TABLE ONLY public.profiles ALTER COLUMN first_name SET (pg_attver=32802672);
ALTER TABLE ONLY public.profiles ALTER COLUMN last_name SET (pg_attver=32802672);
ALTER TABLE ONLY public.profiles ALTER COLUMN role SET (pg_attver=32802672);
ALTER TABLE ONLY public.profiles ALTER COLUMN preferred_language SET (pg_attver=32802672);
ALTER TABLE ONLY public.profiles ALTER COLUMN created_at SET (pg_attver=32802672);


--
-- Name: TABLE profiles; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.profiles IS 'one row per account; the role is guarded by a trigger';


--
-- Name: COLUMN profiles.role; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.profiles.role IS 'admin | staff | partner | client; a note with ''quotes'' and a ; semicolon';


--
-- Name: promo_windows; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.promo_windows (
    id integer NOT NULL,
    name text NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    coupon_code text,
    delay_seconds integer DEFAULT 6 NOT NULL,
    starts_at timestamp with time zone,
    ends_at timestamp with time zone,
    content jsonb DEFAULT '{}'::jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT promo_windows_name_check CHECK (((char_length(btrim(name)) >= 1) AND (char_length(btrim(name)) <= 80)))
);
ALTER TABLE ONLY public.promo_windows ALTER COLUMN id SET (pg_attver=33141424);
ALTER TABLE ONLY public.promo_windows ALTER COLUMN name SET (pg_attver=33141424);
ALTER TABLE ONLY public.promo_windows ALTER COLUMN enabled SET (pg_attver=33141424);
ALTER TABLE ONLY public.promo_windows ALTER COLUMN coupon_code SET (pg_attver=33141424);
ALTER TABLE ONLY public.promo_windows ALTER COLUMN delay_seconds SET (pg_attver=33141424);
ALTER TABLE ONLY public.promo_windows ALTER COLUMN starts_at SET (pg_attver=33141424);
ALTER TABLE ONLY public.promo_windows ALTER COLUMN ends_at SET (pg_attver=33141424);
ALTER TABLE ONLY public.promo_windows ALTER COLUMN content SET (pg_attver=33141424);
ALTER TABLE ONLY public.promo_windows ALTER COLUMN updated_at SET (pg_attver=33141424);


--
-- Name: promo_windows_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.promo_windows ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.promo_windows_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: bookings bookings_no_overlap; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bookings
    ADD CONSTRAINT bookings_no_overlap EXCLUDE USING gist (staff_id WITH =, public.booking_slot(date, "time", duration) WITH &&) WHERE (((status <> ALL (ARRAY['draft'::text, 'cancelled'::text])) AND (staff_id IS NOT NULL) AND (date >= '2026-11-24'::date)));


--
-- Name: promo_windows promo_windows_no_overlap; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.promo_windows
    ADD CONSTRAINT promo_windows_no_overlap EXCLUDE USING gist (tstzrange(COALESCE(starts_at, '-infinity'::timestamp with time zone), COALESCE(ends_at, 'infinity'::timestamp with time zone), '[]'::text) WITH &&) WHERE (enabled);


--
-- Name: profiles profiles_guard_role; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER profiles_guard_role BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.profiles_guard_role();


--
-- Name: profiles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: profiles profiles read own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "profiles read own" ON public.profiles FOR SELECT TO authenticated USING ((id = auth.uid()));


--
-- Name: SCHEMA public; Type: ACL; Schema: -; Owner: -
--

GRANT USAGE ON SCHEMA public TO anon;
GRANT USAGE ON SCHEMA public TO authenticated;


--
-- Name: FUNCTION admin_set_user_password(p_user_id uuid, p_new_password text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_set_user_password(p_user_id uuid, p_new_password text) FROM PUBLIC;


--
-- Name: FUNCTION get_user_role(user_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.get_user_role(user_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.get_user_role(user_id uuid) TO authenticated;


--
-- Name: SEQUENCE memberships_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON SEQUENCE public.memberships_id_seq TO anon;
GRANT SELECT,USAGE ON SEQUENCE public.memberships_id_seq TO authenticated;


--
-- Name: TABLE profiles; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.profiles TO anon;
GRANT SELECT ON TABLE public.profiles TO authenticated;


--
-- Name: COLUMN profiles.first_name; Type: ACL; Schema: public; Owner: -
--

GRANT UPDATE(first_name) ON TABLE public.profiles TO authenticated;


--
-- Name: COLUMN profiles.last_name; Type: ACL; Schema: public; Owner: -
--

GRANT UPDATE(last_name) ON TABLE public.profiles TO authenticated;


--
-- Name: DEFAULT PRIVILEGES FOR SEQUENCES; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT SELECT,USAGE ON SEQUENCES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT SELECT,USAGE ON SEQUENCES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO project_admin;


--
-- Name: DEFAULT PRIVILEGES FOR SEQUENCES; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE project_admin IN SCHEMA public GRANT SELECT,USAGE ON SEQUENCES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE project_admin IN SCHEMA public GRANT SELECT,USAGE ON SEQUENCES TO authenticated;


--
-- Name: DEFAULT PRIVILEGES FOR FUNCTIONS; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO project_admin;


--
-- Name: DEFAULT PRIVILEGES FOR TABLES; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT SELECT,INSERT,DELETE,UPDATE ON TABLES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT SELECT,INSERT,DELETE,UPDATE ON TABLES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLES TO project_admin;


--
-- Name: DEFAULT PRIVILEGES FOR TABLES; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE project_admin IN SCHEMA public GRANT SELECT,INSERT,DELETE,UPDATE ON TABLES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE project_admin IN SCHEMA public GRANT SELECT,INSERT,DELETE,UPDATE ON TABLES TO authenticated;


--
-- PostgreSQL database dump complete
--

\\unrestrict e0NnSHaBBmiFZvZ0f62lfe0YQny9WVA9dZHkuXMxsp0Yfmb97zN7TgfbXbaF1BQ


`;
