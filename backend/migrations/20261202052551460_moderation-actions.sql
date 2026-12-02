-- Up Migration

CREATE TYPE public.mod_action AS ENUM (
    'claim',
    'view_evidence',
    'dismiss',
    'hide_content',
    'warn',
    'suspend',
    'ban',
    'restore',
    'grant_role',
    'revoke_role'
);

-- Sin ON DELETE en las llaves: un SET NULL o CASCADE sería una modificación de la bitácora.
CREATE TABLE public.moderation_actions (
    action_id     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    moderator_id  uuid NOT NULL REFERENCES public.users (user_id),
    action        public.mod_action NOT NULL,
    target_type   public.report_target NOT NULL,
    target_id     uuid NOT NULL,
    report_id     uuid REFERENCES public.reports (report_id),
    role          public.staff_role,
    suspend_until timestamptz,
    notes         text CHECK (char_length(notes) <= 1000),
    created_at    timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT moderation_actions_suspend_until CHECK ((action = 'suspend') = (suspend_until IS NOT NULL)),
    CONSTRAINT moderation_actions_role CHECK ((action IN ('grant_role', 'revoke_role')) = (role IS NOT NULL)),
    CONSTRAINT moderation_actions_ban_notes CHECK (action <> 'ban' OR char_length(btrim(notes)) >= 10)
);

CREATE INDEX moderation_actions_created_idx ON public.moderation_actions (created_at DESC);
CREATE INDEX moderation_actions_moderator_idx ON public.moderation_actions (moderator_id, created_at DESC);
CREATE INDEX moderation_actions_target_idx ON public.moderation_actions (target_type, target_id);
CREATE INDEX moderation_actions_report_idx ON public.moderation_actions (report_id) WHERE report_id IS NOT NULL;

CREATE FUNCTION public.moderation_actions_immutable() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path = ''
AS $$
BEGIN
    RAISE EXCEPTION 'moderation_actions es solo de inserción (% bloqueado)', TG_OP
        USING ERRCODE = 'insufficient_privilege';
END
$$;

REVOKE ALL ON FUNCTION public.moderation_actions_immutable() FROM PUBLIC, authenticated, app_system;

CREATE TRIGGER moderation_actions_no_update_delete
    BEFORE UPDATE OR DELETE ON public.moderation_actions
    FOR EACH ROW EXECUTE FUNCTION public.moderation_actions_immutable();

CREATE TRIGGER moderation_actions_no_truncate
    BEFORE TRUNCATE ON public.moderation_actions
    FOR EACH STATEMENT EXECUTE FUNCTION public.moderation_actions_immutable();

REVOKE ALL ON public.moderation_actions FROM PUBLIC, anon, authenticated, app_system;
GRANT SELECT, INSERT ON public.moderation_actions TO app_system;

ALTER TABLE public.moderation_actions ENABLE ROW LEVEL SECURITY;

CREATE POLICY moderation_actions_read ON public.moderation_actions
    FOR SELECT TO app_system
    USING (true);

CREATE POLICY moderation_actions_insert ON public.moderation_actions
    FOR INSERT TO app_system
    WITH CHECK (true);

-- Down Migration

DROP TABLE public.moderation_actions;
DROP FUNCTION public.moderation_actions_immutable();
DROP TYPE public.mod_action;
