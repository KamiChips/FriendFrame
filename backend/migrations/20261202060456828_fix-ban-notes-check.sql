-- Up Migration

ALTER TABLE public.moderation_actions
    DROP CONSTRAINT moderation_actions_ban_notes,
    ADD CONSTRAINT moderation_actions_ban_notes
        CHECK (action <> 'ban' OR coalesce(char_length(btrim(notes)), 0) >= 10);

-- Down Migration

ALTER TABLE public.moderation_actions
    DROP CONSTRAINT moderation_actions_ban_notes,
    ADD CONSTRAINT moderation_actions_ban_notes
        CHECK (action <> 'ban' OR char_length(btrim(notes)) >= 10);
