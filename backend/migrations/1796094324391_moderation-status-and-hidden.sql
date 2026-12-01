-- Up Migration

CREATE TYPE public.account_status AS ENUM (
    'active',
    'suspended',
    'banned'
);

-- ============================================================================
-- COLUMNAS DE MODERACIÓN
-- ============================================================================

ALTER TABLE public.users
    ADD COLUMN account_status public.account_status NOT NULL DEFAULT 'active',
    ADD COLUMN suspended_until timestamp with time zone;

ALTER TABLE public.posts
    ADD COLUMN hidden_at timestamp with time zone;

ALTER TABLE public.fragments
    ADD COLUMN hidden_at timestamp with time zone;

ALTER TABLE public.comments
    ADD COLUMN hidden_at timestamp with time zone;

-- ============================================================================
-- ÍNDICES PARCIALES
-- ============================================================================

CREATE INDEX idx_posts_visible_profile
    ON public.posts USING btree (account_owner_id, created_at DESC)
    WHERE (hidden_at IS NULL);

CREATE INDEX idx_fragments_visible_profile
    ON public.fragments USING btree (account_owner_id, created_at DESC)
    WHERE (hidden_at IS NULL);

CREATE INDEX idx_comments_visible_post
    ON public.comments USING btree (post_id, created_at)
    WHERE (hidden_at IS NULL);

CREATE INDEX idx_comments_visible_fragment
    ON public.comments USING btree (fragment_id, created_at)
    WHERE (hidden_at IS NULL);

CREATE INDEX idx_users_moderated
    ON public.users USING btree (account_status)
    WHERE (account_status <> 'active');

-- ============================================================================
-- SEGURIDAD: el rol authenticated (withUser) no puede alterar moderación
-- ============================================================================

CREATE OR REPLACE FUNCTION public.protect_user_moderation_fields() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_catalog'
    AS $$
BEGIN
    IF current_user = 'authenticated' AND (
        NEW.account_status IS DISTINCT FROM OLD.account_status OR
        NEW.suspended_until IS DISTINCT FROM OLD.suspended_until
    ) THEN
        RAISE EXCEPTION 'No tienes permiso para modificar account_status ni suspended_until'
            USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.protect_content_hidden_at() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_catalog'
    AS $$
BEGIN
    IF current_user = 'authenticated' AND NEW.hidden_at IS DISTINCT FROM OLD.hidden_at THEN
        RAISE EXCEPTION 'No tienes permiso para modificar hidden_at'
            USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_users_protect_moderation
    BEFORE UPDATE ON public.users
    FOR EACH ROW EXECUTE FUNCTION public.protect_user_moderation_fields();

CREATE TRIGGER trg_posts_protect_hidden
    BEFORE UPDATE ON public.posts
    FOR EACH ROW EXECUTE FUNCTION public.protect_content_hidden_at();

CREATE TRIGGER trg_fragments_protect_hidden
    BEFORE UPDATE ON public.fragments
    FOR EACH ROW EXECUTE FUNCTION public.protect_content_hidden_at();

CREATE TRIGGER trg_comments_protect_hidden
    BEFORE UPDATE ON public.comments
    FOR EACH ROW EXECUTE FUNCTION public.protect_content_hidden_at();

-- Down Migration

DROP TRIGGER IF EXISTS trg_comments_protect_hidden ON public.comments;
DROP TRIGGER IF EXISTS trg_fragments_protect_hidden ON public.fragments;
DROP TRIGGER IF EXISTS trg_posts_protect_hidden ON public.posts;
DROP TRIGGER IF EXISTS trg_users_protect_moderation ON public.users;

DROP FUNCTION IF EXISTS public.protect_content_hidden_at();
DROP FUNCTION IF EXISTS public.protect_user_moderation_fields();

DROP INDEX IF EXISTS public.idx_users_moderated;
DROP INDEX IF EXISTS public.idx_comments_visible_fragment;
DROP INDEX IF EXISTS public.idx_comments_visible_post;
DROP INDEX IF EXISTS public.idx_fragments_visible_profile;
DROP INDEX IF EXISTS public.idx_posts_visible_profile;

ALTER TABLE public.comments DROP COLUMN IF EXISTS hidden_at;
ALTER TABLE public.fragments DROP COLUMN IF EXISTS hidden_at;
ALTER TABLE public.posts DROP COLUMN IF EXISTS hidden_at;
ALTER TABLE public.users
    DROP COLUMN IF EXISTS suspended_until,
    DROP COLUMN IF EXISTS account_status;

DROP TYPE IF EXISTS public.account_status;