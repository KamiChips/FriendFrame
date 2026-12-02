-- Up Migration

CREATE TYPE public.account_status AS ENUM ('active', 'suspended', 'banned');

ALTER TABLE public.users
    ADD COLUMN account_status public.account_status NOT NULL DEFAULT 'active',
    ADD COLUMN suspended_until timestamptz,
    ADD CONSTRAINT users_suspended_until CHECK ((account_status = 'suspended') = (suspended_until IS NOT NULL));

ALTER TABLE public.posts ADD COLUMN hidden_at timestamptz;
ALTER TABLE public.fragments ADD COLUMN hidden_at timestamptz;
ALTER TABLE public.comments ADD COLUMN hidden_at timestamptz;

CREATE INDEX users_sanctioned_idx ON public.users (account_status, suspended_until)
    WHERE account_status <> 'active';
CREATE INDEX posts_hidden_idx ON public.posts (author_id, hidden_at) WHERE hidden_at IS NOT NULL;
CREATE INDEX fragments_hidden_idx ON public.fragments (author_id, hidden_at) WHERE hidden_at IS NOT NULL;
CREATE INDEX comments_hidden_idx ON public.comments (user_id, hidden_at) WHERE hidden_at IS NOT NULL;

-- Las policies de UPDATE dejan al usuario editar su fila completa; los permisos por columna
-- le quitan las columnas de moderación sin cambiar lo que la app ya hace.
REVOKE INSERT, UPDATE ON public.users, public.posts, public.fragments, public.comments FROM authenticated;

GRANT INSERT (user_id, full_name, username, email, profile_pic, created_at, updated_at, email_confirmed_at),
      UPDATE (user_id, full_name, username, email, profile_pic, created_at, updated_at, email_confirmed_at)
    ON public.users TO authenticated;

GRANT INSERT (post_id, author_id, account_owner_id, media, description, created_at, updated_at, media_type),
      UPDATE (post_id, author_id, account_owner_id, media, description, created_at, updated_at, media_type)
    ON public.posts TO authenticated;

GRANT INSERT (fragment_id, author_id, account_owner_id, content, created_at, updated_at),
      UPDATE (fragment_id, author_id, account_owner_id, content, created_at, updated_at)
    ON public.fragments TO authenticated;

GRANT INSERT (comment_id, user_id, post_id, fragment_id, parent_comment_id, content, created_at, updated_at),
      UPDATE (comment_id, user_id, post_id, fragment_id, parent_comment_id, content, created_at, updated_at)
    ON public.comments TO authenticated;

-- Las policies heredadas de Supabase aplican a todos los roles y llaman a auth.uid();
-- sin este permiso el backend no puede sancionar ni ocultar.
GRANT USAGE ON SCHEMA auth TO app_system;
GRANT EXECUTE ON FUNCTION auth.uid() TO app_system;

CREATE POLICY "users: moderation" ON public.users FOR UPDATE TO app_system USING (true) WITH CHECK (true);
CREATE POLICY "posts: moderation" ON public.posts FOR UPDATE TO app_system USING (true) WITH CHECK (true);
CREATE POLICY "fragments: moderation" ON public.fragments FOR UPDATE TO app_system USING (true) WITH CHECK (true);
CREATE POLICY "comments: moderation" ON public.comments FOR UPDATE TO app_system USING (true) WITH CHECK (true);

-- Down Migration

DROP POLICY "comments: moderation" ON public.comments;
DROP POLICY "fragments: moderation" ON public.fragments;
DROP POLICY "posts: moderation" ON public.posts;
DROP POLICY "users: moderation" ON public.users;

REVOKE EXECUTE ON FUNCTION auth.uid() FROM app_system;
REVOKE USAGE ON SCHEMA auth FROM app_system;

REVOKE INSERT, UPDATE ON public.users, public.posts, public.fragments, public.comments FROM authenticated;
GRANT INSERT, UPDATE ON public.users, public.posts, public.fragments, public.comments TO authenticated;

ALTER TABLE public.comments DROP COLUMN hidden_at;
ALTER TABLE public.fragments DROP COLUMN hidden_at;
ALTER TABLE public.posts DROP COLUMN hidden_at;

ALTER TABLE public.users
    DROP CONSTRAINT users_suspended_until,
    DROP COLUMN suspended_until,
    DROP COLUMN account_status;

DROP TYPE public.account_status;
