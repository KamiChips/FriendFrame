-- Up Migration

CREATE TYPE public.staff_role AS ENUM ('moderator', 'admin');

CREATE TABLE public.user_roles (
    user_id    uuid PRIMARY KEY REFERENCES public.users (user_id) ON DELETE CASCADE,
    role       public.staff_role NOT NULL,
    granted_by uuid REFERENCES public.users (user_id) ON DELETE SET NULL,
    granted_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT user_roles_no_self_grant CHECK (granted_by IS DISTINCT FROM user_id)
);

-- Nadie fuera del backend toca esta tabla; los cambios pasan por app_system desde /admin/roles.
REVOKE ALL ON public.user_roles FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_roles TO app_system;

ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;

CREATE POLICY user_roles_system ON public.user_roles
    TO app_system
    USING (true)
    WITH CHECK (true);

-- Down Migration

DROP TABLE public.user_roles;
DROP TYPE public.staff_role;
