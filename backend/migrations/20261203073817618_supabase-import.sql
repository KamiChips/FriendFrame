-- Up Migration

CREATE POLICY "users: import" ON public.users
    FOR INSERT TO app_system
    WITH CHECK (true);

CREATE POLICY "posts: import" ON public.posts
    FOR INSERT TO app_system
    WITH CHECK (true);

CREATE POLICY "fragments: import" ON public.fragments
    FOR INSERT TO app_system
    WITH CHECK (true);

CREATE POLICY "comments: import" ON public.comments
    FOR INSERT TO app_system
    WITH CHECK (true);

-- Down Migration

DROP POLICY "comments: import" ON public.comments;
DROP POLICY "fragments: import" ON public.fragments;
DROP POLICY "posts: import" ON public.posts;
DROP POLICY "users: import" ON public.users;
