
\set ON_ERROR_STOP on

BEGIN;

DROP FUNCTION IF EXISTS public.handle_new_user();
DROP FUNCTION IF EXISTS public.sync_email_confirmation_status();

COMMIT;
