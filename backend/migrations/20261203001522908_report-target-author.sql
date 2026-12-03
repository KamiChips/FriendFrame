-- Up Migration

ALTER TABLE public.reports
    ADD COLUMN target_author_id uuid REFERENCES public.users (user_id) ON DELETE SET NULL;

CREATE INDEX reports_target_author_idx ON public.reports (target_author_id) WHERE target_author_id IS NOT NULL;

CREATE FUNCTION public.reports_set_target_author() RETURNS trigger
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = ''
    AS $$
BEGIN
    NEW.target_author_id := CASE NEW.target_type
        WHEN 'post' THEN (SELECT author_id FROM public.posts WHERE post_id = NEW.target_id)
        WHEN 'fragment' THEN (SELECT author_id FROM public.fragments WHERE fragment_id = NEW.target_id)
        WHEN 'comment' THEN (SELECT user_id FROM public.comments WHERE comment_id = NEW.target_id)
        WHEN 'message' THEN (SELECT sender_id FROM public.messages WHERE message_id = NEW.target_id)
        WHEN 'profile' THEN (SELECT user_id FROM public.users WHERE user_id = NEW.target_id)
    END;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.reports_set_target_author() FROM PUBLIC;

CREATE TRIGGER reports_set_target_author
    BEFORE INSERT ON public.reports
    FOR EACH ROW EXECUTE FUNCTION public.reports_set_target_author();

UPDATE public.reports r
SET target_author_id = COALESCE(p.author_id, f.author_id, c.user_id, m.sender_id, u.user_id)
FROM public.reports base
LEFT JOIN public.posts p ON base.target_type = 'post' AND p.post_id = base.target_id
LEFT JOIN public.fragments f ON base.target_type = 'fragment' AND f.fragment_id = base.target_id
LEFT JOIN public.comments c ON base.target_type = 'comment' AND c.comment_id = base.target_id
LEFT JOIN public.messages m ON base.target_type = 'message' AND m.message_id = base.target_id
LEFT JOIN public.users u ON base.target_type = 'profile' AND u.user_id = base.target_id
WHERE r.report_id = base.report_id;

-- Down Migration

DROP TRIGGER reports_set_target_author ON public.reports;
DROP FUNCTION public.reports_set_target_author();
DROP INDEX public.reports_target_author_idx;
ALTER TABLE public.reports DROP COLUMN target_author_id;
