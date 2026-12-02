-- Capa de compatibilidad con Supabase 
-- Las policies y funciones del schema public usan auth.uid() y los roles
-- authenticated/anon. Aquí los recreamos para que funcionen sin cambios.
-- El backend pone el usuario con:
--   set_config('request.jwt.claims', '{"sub":"<uuid>"}', true)
-- Idempotente: se puede correr varias veces.

\set ON_ERROR_STOP on

BEGIN;

CREATE SCHEMA IF NOT EXISTS auth;

DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN
        CREATE ROLE authenticated NOLOGIN;
    END IF;

    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN
        CREATE ROLE anon NOLOGIN;
    END IF;
END
$$;

CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid
LANGUAGE sql STABLE AS $$
    SELECT (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid
$$;

GRANT USAGE ON SCHEMA auth TO authenticated, anon;
GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated, anon;

COMMIT;
