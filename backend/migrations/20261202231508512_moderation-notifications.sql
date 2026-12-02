-- Up Migration

ALTER TYPE public.notification_type ADD VALUE 'moderation';
ALTER TYPE public.notification_type ADD VALUE 'report_reviewed';

ALTER TABLE public.notifications
    ALTER COLUMN actor_id DROP NOT NULL,
    ADD COLUMN moderation_action public.mod_action,
    ADD CONSTRAINT notifications_moderation_anonymous
        CHECK ((type::text IN ('moderation', 'report_reviewed')) = (actor_id IS NULL)),
    ADD CONSTRAINT notifications_moderation_action
        CHECK (
            (type::text = 'moderation') = (moderation_action IS NOT NULL)
            AND (moderation_action IS NULL OR moderation_action::text IN ('hide_content', 'warn', 'suspend', 'ban'))
        );

-- Down Migration

DELETE FROM public.notifications WHERE type::text IN ('moderation', 'report_reviewed');

ALTER TABLE public.notifications
    DROP CONSTRAINT notifications_moderation_action,
    DROP CONSTRAINT notifications_moderation_anonymous,
    DROP COLUMN moderation_action,
    ALTER COLUMN actor_id SET NOT NULL;

ALTER TYPE public.notification_type RENAME TO notification_type_moderation;
CREATE TYPE public.notification_type AS ENUM ('new_follower', 'new_post', 'new_fragment', 'new_message');
ALTER TABLE public.notifications
    ALTER COLUMN type TYPE public.notification_type USING type::text::public.notification_type;
DROP TYPE public.notification_type_moderation;
