-- Up Migration

ALTER TABLE public.messages ADD COLUMN hidden_at timestamptz;

CREATE INDEX messages_hidden_idx ON public.messages (sender_id, hidden_at) WHERE hidden_at IS NOT NULL;

REVOKE INSERT, UPDATE ON public.messages FROM authenticated;
GRANT INSERT (message_id, chat_id, sender_id, content, is_read, created_at),
      UPDATE (message_id, chat_id, sender_id, content, is_read, created_at)
    ON public.messages TO authenticated;

DROP POLICY "messages: read if member" ON public.messages;
CREATE POLICY "messages: read if member" ON public.messages FOR SELECT
    USING ((hidden_at IS NULL) AND (EXISTS ( SELECT 1
   FROM public.chat_members
  WHERE ((chat_members.chat_id = messages.chat_id) AND (chat_members.user_id = auth.uid())))));

CREATE POLICY "messages: moderation read" ON public.messages FOR SELECT TO app_system USING (true);
CREATE POLICY "messages: moderation" ON public.messages FOR UPDATE TO app_system USING (true) WITH CHECK (true);

CREATE OR REPLACE FUNCTION public.get_inbox(p_user_id uuid) RETURNS TABLE(chat_id uuid, is_group boolean, group_name character varying, created_by uuid, created_at timestamp with time zone, last_msg_content text, last_msg_sender uuid, last_msg_at timestamp with time zone, last_msg_username character varying, unread_count bigint)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_catalog'
    AS $$
  SELECT
    c.chat_id,
    c.is_group,
    c.group_name,
    c.created_by,
    c.created_at,
    lm.content         AS last_msg_content,
    lm.sender_id       AS last_msg_sender,
    lm.created_at      AS last_msg_at,
    u.username         AS last_msg_username,
    COUNT(um.message_id) FILTER (
      WHERE um.is_read = false
        AND um.sender_id <> p_user_id
        AND um.hidden_at IS NULL
        AND NOT public.is_banned(um.sender_id)
    )                  AS unread_count
  FROM public.chat_members cm
  JOIN public.chat c
    ON c.chat_id = cm.chat_id
  -- LATERAL: obtiene el último mensaje de cada chat en el mismo JOIN
  LEFT JOIN LATERAL (
    SELECT content, sender_id, created_at
    FROM public.messages
    WHERE chat_id = c.chat_id
      AND hidden_at IS NULL
      AND NOT public.is_banned(sender_id)
    ORDER BY created_at DESC
    LIMIT 1
  ) lm ON true
  LEFT JOIN public.users u
    ON u.user_id = lm.sender_id
  -- JOIN para calcular no leídos (puede ser NULL si no hay mensajes)
  LEFT JOIN public.messages um
    ON um.chat_id = c.chat_id
  WHERE cm.user_id = p_user_id
  GROUP BY
    c.chat_id,
    c.is_group,
    c.group_name,
    c.created_by,
    c.created_at,
    lm.content,
    lm.sender_id,
    lm.created_at,
    u.username
  ORDER BY COALESCE(lm.created_at, c.created_at) DESC NULLS LAST;
$$;

CREATE OR REPLACE FUNCTION public.get_total_unread_messages(p_user_id uuid) RETURNS bigint
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_catalog'
    AS $$
  SELECT COUNT(m.message_id)
  FROM public.chat_members cm
  JOIN public.messages m
    ON m.chat_id    = cm.chat_id
  WHERE cm.user_id   = p_user_id
    AND m.is_read    = false
    AND m.sender_id <> p_user_id
    AND m.hidden_at IS NULL
    AND NOT public.is_banned(m.sender_id);
$$;

-- Down Migration

CREATE OR REPLACE FUNCTION public.get_inbox(p_user_id uuid) RETURNS TABLE(chat_id uuid, is_group boolean, group_name character varying, created_by uuid, created_at timestamp with time zone, last_msg_content text, last_msg_sender uuid, last_msg_at timestamp with time zone, last_msg_username character varying, unread_count bigint)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_catalog'
    AS $$
  SELECT
    c.chat_id,
    c.is_group,
    c.group_name,
    c.created_by,
    c.created_at,
    lm.content         AS last_msg_content,
    lm.sender_id       AS last_msg_sender,
    lm.created_at      AS last_msg_at,
    u.username         AS last_msg_username,
    COUNT(um.message_id) FILTER (
      WHERE um.is_read = false
        AND um.sender_id <> p_user_id
        AND NOT public.is_banned(um.sender_id)
    )                  AS unread_count
  FROM public.chat_members cm
  JOIN public.chat c
    ON c.chat_id = cm.chat_id
  -- LATERAL: obtiene el último mensaje de cada chat en el mismo JOIN
  LEFT JOIN LATERAL (
    SELECT content, sender_id, created_at
    FROM public.messages
    WHERE chat_id = c.chat_id
      AND NOT public.is_banned(sender_id)
    ORDER BY created_at DESC
    LIMIT 1
  ) lm ON true
  LEFT JOIN public.users u
    ON u.user_id = lm.sender_id
  -- JOIN para calcular no leídos (puede ser NULL si no hay mensajes)
  LEFT JOIN public.messages um
    ON um.chat_id = c.chat_id
  WHERE cm.user_id = p_user_id
  GROUP BY
    c.chat_id,
    c.is_group,
    c.group_name,
    c.created_by,
    c.created_at,
    lm.content,
    lm.sender_id,
    lm.created_at,
    u.username
  ORDER BY COALESCE(lm.created_at, c.created_at) DESC NULLS LAST;
$$;

CREATE OR REPLACE FUNCTION public.get_total_unread_messages(p_user_id uuid) RETURNS bigint
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_catalog'
    AS $$
  SELECT COUNT(m.message_id)
  FROM public.chat_members cm
  JOIN public.messages m
    ON m.chat_id    = cm.chat_id
  WHERE cm.user_id   = p_user_id
    AND m.is_read    = false
    AND m.sender_id <> p_user_id
    AND NOT public.is_banned(m.sender_id);
$$;

DROP POLICY "messages: moderation" ON public.messages;
DROP POLICY "messages: moderation read" ON public.messages;
DROP POLICY "messages: read if member" ON public.messages;
CREATE POLICY "messages: read if member" ON public.messages FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.chat_members
  WHERE ((chat_members.chat_id = messages.chat_id) AND (chat_members.user_id = auth.uid())))));

REVOKE INSERT, UPDATE ON public.messages FROM authenticated;
GRANT INSERT, UPDATE ON public.messages TO authenticated;

ALTER TABLE public.messages DROP COLUMN hidden_at;
