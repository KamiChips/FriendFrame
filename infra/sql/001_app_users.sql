\set ON_ERROR_STOP on

\if :{?app_password}
\else
    \echo 'ERROR: falta -v app_password=...'
    \quit 1
\endif

BEGIN;

DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN
        CREATE ROLE authenticated NOLOGIN;
    END IF;

    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'app_system') THEN
        CREATE ROLE app_system NOLOGIN;
    END IF;

    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'app_user') THEN
        CREATE ROLE app_user LOGIN NOINHERIT;
    END IF;
END
$$;

ALTER ROLE app_user WITH LOGIN NOINHERIT PASSWORD :'app_password';

ALTER ROLE app_user CONNECTION LIMIT 20;

GRANT authenticated TO app_user;
GRANT app_system TO app_user;

REVOKE CREATE ON SCHEMA public FROM PUBLIC;

GRANT CONNECT ON DATABASE friendframe TO app_user;
GRANT USAGE ON SCHEMA public TO authenticated, app_system;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_system;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_system;

ALTER DEFAULT PRIVILEGES FOR ROLE ffadmin IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_system;
ALTER DEFAULT PRIVILEGES FOR ROLE ffadmin IN SCHEMA public
    GRANT USAGE, SELECT ON SEQUENCES TO app_system;

COMMIT;

SELECT r.rolname         AS rol,
       r.rolcanlogin     AS login,
       r.rolinherit      AS hereda,
       r.rolbypassrls    AS salta_rls,
       r.rolconnlimit    AS max_conexiones,
       ARRAY(SELECT m.rolname
             FROM pg_auth_members am
             JOIN pg_roles m ON m.oid = am.roleid
             WHERE am.member = r.oid) AS miembro_de
FROM pg_roles r
WHERE r.rolname IN ('app_user', 'authenticated', 'app_system')
ORDER BY r.rolname;
