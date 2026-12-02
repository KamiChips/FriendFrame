-- Up Migration

CREATE FUNCTION public.is_banned(p_user_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_catalog'
    AS $$
  SELECT EXISTS (SELECT 1 FROM users WHERE user_id = p_user_id AND account_status = 'banned');
$$;

REVOKE ALL ON FUNCTION public.is_banned(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_banned(uuid) TO authenticated, app_system;

-- El autor sigue viendo su contenido oculto; el panel (app_system) lo ve todo.
DROP POLICY "posts: read all" ON public.posts;
CREATE POLICY "posts: read visible" ON public.posts FOR SELECT
    USING ((hidden_at IS NULL AND NOT public.is_banned(author_id)) OR auth.uid() = author_id);
CREATE POLICY "posts: moderation read" ON public.posts FOR SELECT TO app_system USING (true);

DROP POLICY "fragments: read all" ON public.fragments;
CREATE POLICY "fragments: read visible" ON public.fragments FOR SELECT
    USING ((hidden_at IS NULL AND NOT public.is_banned(author_id)) OR auth.uid() = author_id);
CREATE POLICY "fragments: moderation read" ON public.fragments FOR SELECT TO app_system USING (true);

DROP POLICY "comments: read all" ON public.comments;
CREATE POLICY "comments: read visible" ON public.comments FOR SELECT
    USING ((hidden_at IS NULL AND NOT public.is_banned(user_id)) OR auth.uid() = user_id);
CREATE POLICY "comments: moderation read" ON public.comments FOR SELECT TO app_system USING (true);

CREATE OR REPLACE FUNCTION public.count_friends(target_user_id uuid) RETURNS bigint
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_catalog'
    AS $$
  SELECT COUNT(*)
  FROM follows f1
  JOIN follows f2
    ON f1.follower_id  = f2.following_id
   AND f1.following_id = f2.follower_id
  JOIN users u ON u.user_id = f1.follower_id
  WHERE f1.following_id = target_user_id
    AND u.account_status <> 'banned';
$$;

CREATE OR REPLACE FUNCTION public.get_comment_stats(comment_ids uuid[], current_user_id uuid) RETURNS TABLE(comment_id uuid, likes_count bigint, replies_count bigint, liked_by_me boolean)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_catalog'
    AS $$
  SELECT
    c.comment_id,
    0::BIGINT AS likes_count,
    COUNT(DISTINCT r.comment_id) AS replies_count,
    FALSE AS liked_by_me
  FROM unnest(comment_ids) AS cid(comment_id)
  JOIN public.comments c  ON c.comment_id        = cid.comment_id
  LEFT JOIN public.comments r
    ON r.parent_comment_id = c.comment_id
   AND r.hidden_at IS NULL
   AND NOT public.is_banned(r.user_id)
  WHERE (c.hidden_at IS NULL AND NOT public.is_banned(c.user_id))
     OR c.user_id = current_user_id
  GROUP BY c.comment_id;
$$;

CREATE OR REPLACE FUNCTION public.get_followers_with_relationship(target_user_id uuid, current_user_id uuid, p_limit integer DEFAULT 30, p_offset integer DEFAULT 0) RETURNS TABLE(user_id uuid, full_name character varying, username character varying, profile_pic text, i_follow_them boolean, is_friend boolean)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_catalog'
    AS $$
  SELECT
    u.user_id,
    u.full_name,
    u.username,
    u.profile_pic,
    EXISTS (
      SELECT 1 FROM follows
      WHERE follower_id  = current_user_id
        AND following_id = u.user_id
    ) AS i_follow_them,
    EXISTS (
      SELECT 1 FROM follows f1
      JOIN follows f2
        ON f1.follower_id  = f2.following_id
       AND f1.following_id = f2.follower_id
      WHERE f1.follower_id  = current_user_id
        AND f1.following_id = u.user_id
    ) AS is_friend
  FROM follows f
  JOIN public.users u ON u.user_id = f.follower_id
  WHERE f.following_id = target_user_id
    AND u.account_status <> 'banned'
  ORDER BY f.created_at DESC
  LIMIT p_limit OFFSET p_offset;
$$;

CREATE OR REPLACE FUNCTION public.get_following_with_relationship(target_user_id uuid, current_user_id uuid, p_limit integer DEFAULT 30, p_offset integer DEFAULT 0) RETURNS TABLE(user_id uuid, full_name character varying, username character varying, profile_pic text, i_follow_them boolean, is_friend boolean)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_catalog'
    AS $$
  SELECT
    u.user_id,
    u.full_name,
    u.username,
    u.profile_pic,
    EXISTS (
      SELECT 1 FROM follows
      WHERE follower_id  = current_user_id
        AND following_id = u.user_id
    ) AS i_follow_them,
    EXISTS (
      SELECT 1 FROM follows f1
      JOIN follows f2
        ON f1.follower_id  = f2.following_id
       AND f1.following_id = f2.follower_id
      WHERE f1.follower_id  = current_user_id
        AND f1.following_id = u.user_id
    ) AS is_friend
  FROM follows f
  JOIN public.users u ON u.user_id = f.following_id
  WHERE f.follower_id = target_user_id
    AND u.account_status <> 'banned'
  ORDER BY f.created_at DESC
  LIMIT p_limit OFFSET p_offset;
$$;

CREATE OR REPLACE FUNCTION public.get_friends(target_user_id uuid) RETURNS TABLE(user_id uuid, full_name character varying, username character varying, profile_pic text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_catalog'
    AS $$
  SELECT
    u.user_id,
    u.full_name,
    u.username,
    u.profile_pic
  FROM follows f1
  JOIN follows f2
    ON f1.follower_id  = f2.following_id
   AND f1.following_id = f2.follower_id
  JOIN public.users u ON u.user_id = f1.follower_id
  WHERE f1.following_id = target_user_id
    AND u.account_status <> 'banned'
  ORDER BY u.full_name ASC;
$$;

CREATE OR REPLACE FUNCTION public.get_home_feed(p_user_id uuid, p_limit integer DEFAULT 21, p_offset integer DEFAULT 0) RETURNS TABLE(id uuid, pub_type text, author_id uuid, account_owner_id uuid, media text, media_type text, description text, content text, created_at timestamp with time zone, author_username character varying, author_full_name character varying, author_pic text, owner_username character varying, owner_full_name character varying, owner_pic text, likes_count bigint, comments_count bigint, shares_count bigint, liked_by_me boolean)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_catalog'
    AS $$

  SELECT
    p.post_id         AS id,
    'post'::TEXT      AS pub_type,
    p.author_id,
    p.account_owner_id,
    p.media,
    p.media_type::TEXT,
    p.description,
    NULL::TEXT        AS content,
    p.created_at,
    a.username        AS author_username,
    a.full_name       AS author_full_name,
    a.profile_pic     AS author_pic,
    o.username        AS owner_username,
    o.full_name       AS owner_full_name,
    o.profile_pic     AS owner_pic,
    COUNT(DISTINCT l.like_id)              AS likes_count,
    COUNT(DISTINCT c.comment_id)           AS comments_count,
    COUNT(DISTINCT s.share_id)             AS shares_count,
    BOOL_OR(l.user_id = p_user_id)        AS liked_by_me
  FROM public.posts p
  -- Solo de personas que sigue el usuario
  JOIN public.follows f
    ON f.follower_id  = p_user_id
   AND f.following_id = p.author_id
  JOIN public.users a ON a.user_id = p.author_id
  JOIN public.users o ON o.user_id = p.account_owner_id
  LEFT JOIN public.likes    l ON l.post_id = p.post_id
  LEFT JOIN public.comments c ON c.post_id = p.post_id AND c.hidden_at IS NULL
  LEFT JOIN public.shares   s ON s.post_id = p.post_id
  WHERE p.hidden_at IS NULL
    AND a.account_status <> 'banned'
    AND o.account_status <> 'banned'
  GROUP BY
    p.post_id, p.media, p.media_type, p.description,
    p.author_id, p.account_owner_id, p.created_at,
    a.username, a.full_name, a.profile_pic,
    o.username, o.full_name, o.profile_pic

  UNION ALL

  -- Fragments de personas que sigue el usuario
  SELECT
    fr.fragment_id    AS id,
    'fragment'::TEXT  AS pub_type,
    fr.author_id,
    fr.account_owner_id,
    NULL::TEXT        AS media,
    NULL::TEXT        AS media_type,
    NULL::TEXT        AS description,
    fr.content,
    fr.created_at,
    a.username        AS author_username,
    a.full_name       AS author_full_name,
    a.profile_pic     AS author_pic,
    o.username        AS owner_username,
    o.full_name       AS owner_full_name,
    o.profile_pic     AS owner_pic,
    COUNT(DISTINCT l.like_id)              AS likes_count,
    COUNT(DISTINCT c.comment_id)           AS comments_count,
    COUNT(DISTINCT s.share_id)             AS shares_count,
    BOOL_OR(l.user_id = p_user_id)        AS liked_by_me
  FROM public.fragments fr
  JOIN public.follows f
    ON f.follower_id  = p_user_id
   AND f.following_id = fr.author_id
  JOIN public.users a ON a.user_id = fr.author_id
  JOIN public.users o ON o.user_id = fr.account_owner_id
  LEFT JOIN public.likes    l ON l.fragment_id = fr.fragment_id
  LEFT JOIN public.comments c ON c.fragment_id = fr.fragment_id AND c.hidden_at IS NULL
  LEFT JOIN public.shares   s ON s.fragment_id = fr.fragment_id
  WHERE fr.hidden_at IS NULL
    AND a.account_status <> 'banned'
    AND o.account_status <> 'banned'
  GROUP BY
    fr.fragment_id, fr.content,
    fr.author_id, fr.account_owner_id, fr.created_at,
    a.username, a.full_name, a.profile_pic,
    o.username, o.full_name, o.profile_pic

  ORDER BY created_at DESC NULLS LAST
  LIMIT p_limit OFFSET p_offset;

$$;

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

CREATE OR REPLACE FUNCTION public.get_profile_stats(target_user_id uuid) RETURNS TABLE(followers_count bigint, following_count bigint, friends_count bigint, posts_count bigint, fragments_count bigint)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_catalog'
    AS $$
  SELECT
    (SELECT COUNT(*) FROM follows f JOIN users u ON u.user_id = f.follower_id
     WHERE f.following_id = target_user_id AND u.account_status <> 'banned') AS followers_count,
    (SELECT COUNT(*) FROM follows f JOIN users u ON u.user_id = f.following_id
     WHERE f.follower_id = target_user_id AND u.account_status <> 'banned') AS following_count,
    count_friends(target_user_id) AS friends_count,
    (SELECT COUNT(*) FROM posts
     WHERE account_owner_id = target_user_id AND hidden_at IS NULL AND NOT is_banned(author_id)) AS posts_count,
    (SELECT COUNT(*) FROM fragments
     WHERE account_owner_id = target_user_id AND hidden_at IS NULL AND NOT is_banned(author_id)) AS fragments_count;
$$;

CREATE OR REPLACE FUNCTION public.get_publication_counts(post_ids uuid[], fragment_ids uuid[], current_user_id uuid) RETURNS TABLE(pub_id uuid, pub_type text, likes_count bigint, comments_count bigint, shares_count bigint, liked_by_me boolean)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_catalog'
    AS $$
  SELECT
    p.post_id AS pub_id,
    'post'    AS pub_type,
    COUNT(DISTINCT l.like_id)            AS likes_count,
    COUNT(DISTINCT c.comment_id)         AS comments_count,
    COUNT(DISTINCT s.share_id)           AS shares_count,
    BOOL_OR(l.user_id = current_user_id) AS liked_by_me
  FROM unnest(post_ids) AS pid(post_id)
  JOIN public.posts p ON p.post_id = pid.post_id
  LEFT JOIN public.likes    l ON l.post_id = p.post_id
  LEFT JOIN public.comments c ON c.post_id = p.post_id AND c.hidden_at IS NULL
  LEFT JOIN public.shares   s ON s.post_id = p.post_id
  WHERE (p.hidden_at IS NULL AND NOT public.is_banned(p.author_id))
     OR p.author_id = current_user_id
  GROUP BY p.post_id

  UNION ALL

  SELECT
    f.fragment_id AS pub_id,
    'fragment'    AS pub_type,
    COUNT(DISTINCT l.like_id)            AS likes_count,
    COUNT(DISTINCT c.comment_id)         AS comments_count,
    COUNT(DISTINCT s.share_id)           AS shares_count,
    BOOL_OR(l.user_id = current_user_id) AS liked_by_me
  FROM unnest(fragment_ids) AS fid(fragment_id)
  JOIN public.fragments f ON f.fragment_id = fid.fragment_id
  LEFT JOIN public.likes    l ON l.fragment_id = f.fragment_id
  LEFT JOIN public.comments c ON c.fragment_id = f.fragment_id AND c.hidden_at IS NULL
  LEFT JOIN public.shares   s ON s.fragment_id = f.fragment_id
  WHERE (f.hidden_at IS NULL AND NOT public.is_banned(f.author_id))
     OR f.author_id = current_user_id
  GROUP BY f.fragment_id;
$$;

CREATE OR REPLACE FUNCTION public.get_users_with_relationship(user_ids uuid[], current_user_id uuid) RETURNS TABLE(user_id uuid, full_name character varying, username character varying, profile_pic text, i_follow_them boolean, is_friend boolean)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_catalog'
    AS $$
  SELECT
    u.user_id,
    u.full_name,
    u.username,
    u.profile_pic,
    EXISTS (
      SELECT 1 FROM follows
      WHERE follower_id  = current_user_id
        AND following_id = u.user_id
    ) AS i_follow_them,
    EXISTS (
      SELECT 1 FROM follows f1
      JOIN follows f2
        ON f1.follower_id  = f2.following_id
       AND f1.following_id = f2.follower_id
      WHERE f1.follower_id  = current_user_id
        AND f1.following_id = u.user_id
    ) AS is_friend
  FROM public.users u
  WHERE u.user_id = ANY(user_ids)
    AND u.account_status <> 'banned';
$$;

CREATE OR REPLACE FUNCTION public.search_users(search_query text, current_user_id uuid, result_limit integer DEFAULT 20) RETURNS TABLE(user_id uuid, full_name character varying, username character varying, profile_pic text, i_follow_them boolean, is_friend boolean)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_catalog'
    AS $$
  SELECT
    u.user_id,
    u.full_name,
    u.username,
    u.profile_pic,
    EXISTS (
      SELECT 1 FROM follows
      WHERE follower_id  = current_user_id
        AND following_id = u.user_id
    ) AS i_follow_them,
    EXISTS (
      SELECT 1 FROM follows f1
      JOIN follows f2
        ON f1.follower_id  = f2.following_id
       AND f1.following_id = f2.follower_id
      WHERE f1.follower_id  = current_user_id
        AND f1.following_id = u.user_id
    ) AS is_friend
  FROM public.users u
  WHERE
    u.user_id <> current_user_id
    AND u.account_status <> 'banned'
    AND (
      u.username  ILIKE '%' || search_query || '%'
      OR u.full_name ILIKE '%' || search_query || '%'
    )
    AND u.user_id NOT IN (
      SELECT blocked_id FROM blocks WHERE blocker_id = current_user_id
      UNION
      SELECT blocker_id FROM blocks WHERE blocked_id = current_user_id
    )
  ORDER BY
    -- Priorizar coincidencias exactas de username
    CASE WHEN u.username = search_query THEN 0 ELSE 1 END,
    u.full_name ASC
  LIMIT result_limit;
$$;

CREATE OR REPLACE FUNCTION public.toggle_like(p_user_id uuid, p_post_id uuid DEFAULT NULL::uuid, p_fragment_id uuid DEFAULT NULL::uuid) RETURNS TABLE(liked boolean, likes_count bigint)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_catalog'
    AS $$
DECLARE
  v_liked BOOLEAN;
BEGIN
  -- Validar que exactamente uno de los dos es NOT NULL
  IF (p_post_id IS NULL) = (p_fragment_id IS NULL) THEN
    RAISE EXCEPTION 'Especifica exactamente uno: p_post_id o p_fragment_id';
  END IF;

  IF p_post_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM posts
      WHERE post_id = p_post_id
        AND hidden_at IS NULL
        AND NOT is_banned(author_id)
    ) THEN
      RAISE EXCEPTION 'Publicación no disponible' USING ERRCODE = 'no_data_found';
    END IF;

    IF EXISTS (
      SELECT 1 FROM likes WHERE user_id = p_user_id AND post_id = p_post_id
    ) THEN
      DELETE FROM likes WHERE user_id = p_user_id AND post_id = p_post_id;
      v_liked := FALSE;
    ELSE
      INSERT INTO likes (user_id, post_id) VALUES (p_user_id, p_post_id);
      v_liked := TRUE;
    END IF;
    RETURN QUERY SELECT v_liked, COUNT(*) FROM likes WHERE post_id = p_post_id;
  ELSE
    IF NOT EXISTS (
      SELECT 1 FROM fragments
      WHERE fragment_id = p_fragment_id
        AND hidden_at IS NULL
        AND NOT is_banned(author_id)
    ) THEN
      RAISE EXCEPTION 'Publicación no disponible' USING ERRCODE = 'no_data_found';
    END IF;

    IF EXISTS (
      SELECT 1 FROM likes WHERE user_id = p_user_id AND fragment_id = p_fragment_id
    ) THEN
      DELETE FROM likes WHERE user_id = p_user_id AND fragment_id = p_fragment_id;
      v_liked := FALSE;
    ELSE
      INSERT INTO likes (user_id, fragment_id) VALUES (p_user_id, p_fragment_id);
      v_liked := TRUE;
    END IF;
    RETURN QUERY SELECT v_liked, COUNT(*) FROM likes WHERE fragment_id = p_fragment_id;
  END IF;
END;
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

-- Down Migration

DROP POLICY "comments: moderation read" ON public.comments;
DROP POLICY "comments: read visible" ON public.comments;
CREATE POLICY "comments: read all" ON public.comments FOR SELECT USING (true);

DROP POLICY "fragments: moderation read" ON public.fragments;
DROP POLICY "fragments: read visible" ON public.fragments;
CREATE POLICY "fragments: read all" ON public.fragments FOR SELECT USING (true);

DROP POLICY "posts: moderation read" ON public.posts;
DROP POLICY "posts: read visible" ON public.posts;
CREATE POLICY "posts: read all" ON public.posts FOR SELECT USING (true);

CREATE OR REPLACE FUNCTION public.count_friends(target_user_id uuid) RETURNS bigint
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_catalog'
    AS $$
  SELECT COUNT(*)
  FROM follows f1
  JOIN follows f2
    ON f1.follower_id  = f2.following_id
   AND f1.following_id = f2.follower_id
  WHERE f1.following_id = target_user_id;
$$;

CREATE OR REPLACE FUNCTION public.get_comment_stats(comment_ids uuid[], current_user_id uuid) RETURNS TABLE(comment_id uuid, likes_count bigint, replies_count bigint, liked_by_me boolean)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_catalog'
    AS $$
  SELECT
    c.comment_id,
    0::BIGINT AS likes_count,
    COUNT(DISTINCT r.comment_id) AS replies_count,
    FALSE AS liked_by_me
  FROM unnest(comment_ids) AS cid(comment_id)
  JOIN public.comments c  ON c.comment_id        = cid.comment_id
  LEFT JOIN public.comments r ON r.parent_comment_id = c.comment_id
  GROUP BY c.comment_id;
$$;

CREATE OR REPLACE FUNCTION public.get_followers_with_relationship(target_user_id uuid, current_user_id uuid, p_limit integer DEFAULT 30, p_offset integer DEFAULT 0) RETURNS TABLE(user_id uuid, full_name character varying, username character varying, profile_pic text, i_follow_them boolean, is_friend boolean)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_catalog'
    AS $$
  SELECT
    u.user_id,
    u.full_name,
    u.username,
    u.profile_pic,
    EXISTS (
      SELECT 1 FROM follows
      WHERE follower_id  = current_user_id
        AND following_id = u.user_id
    ) AS i_follow_them,
    EXISTS (
      SELECT 1 FROM follows f1
      JOIN follows f2
        ON f1.follower_id  = f2.following_id
       AND f1.following_id = f2.follower_id
      WHERE f1.follower_id  = current_user_id
        AND f1.following_id = u.user_id
    ) AS is_friend
  FROM follows f
  JOIN public.users u ON u.user_id = f.follower_id
  WHERE f.following_id = target_user_id
  ORDER BY f.created_at DESC
  LIMIT p_limit OFFSET p_offset;
$$;

CREATE OR REPLACE FUNCTION public.get_following_with_relationship(target_user_id uuid, current_user_id uuid, p_limit integer DEFAULT 30, p_offset integer DEFAULT 0) RETURNS TABLE(user_id uuid, full_name character varying, username character varying, profile_pic text, i_follow_them boolean, is_friend boolean)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_catalog'
    AS $$
  SELECT
    u.user_id,
    u.full_name,
    u.username,
    u.profile_pic,
    EXISTS (
      SELECT 1 FROM follows
      WHERE follower_id  = current_user_id
        AND following_id = u.user_id
    ) AS i_follow_them,
    EXISTS (
      SELECT 1 FROM follows f1
      JOIN follows f2
        ON f1.follower_id  = f2.following_id
       AND f1.following_id = f2.follower_id
      WHERE f1.follower_id  = current_user_id
        AND f1.following_id = u.user_id
    ) AS is_friend
  FROM follows f
  JOIN public.users u ON u.user_id = f.following_id
  WHERE f.follower_id = target_user_id
  ORDER BY f.created_at DESC
  LIMIT p_limit OFFSET p_offset;
$$;

CREATE OR REPLACE FUNCTION public.get_friends(target_user_id uuid) RETURNS TABLE(user_id uuid, full_name character varying, username character varying, profile_pic text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_catalog'
    AS $$
  SELECT
    u.user_id,
    u.full_name,
    u.username,
    u.profile_pic
  FROM follows f1
  JOIN follows f2
    ON f1.follower_id  = f2.following_id
   AND f1.following_id = f2.follower_id
  JOIN public.users u ON u.user_id = f1.follower_id
  WHERE f1.following_id = target_user_id
  ORDER BY u.full_name ASC;
$$;

CREATE OR REPLACE FUNCTION public.get_home_feed(p_user_id uuid, p_limit integer DEFAULT 21, p_offset integer DEFAULT 0) RETURNS TABLE(id uuid, pub_type text, author_id uuid, account_owner_id uuid, media text, media_type text, description text, content text, created_at timestamp with time zone, author_username character varying, author_full_name character varying, author_pic text, owner_username character varying, owner_full_name character varying, owner_pic text, likes_count bigint, comments_count bigint, shares_count bigint, liked_by_me boolean)
    LANGUAGE sql STABLE SECURITY DEFINER
    AS $$

  SELECT
    p.post_id         AS id,
    'post'::TEXT      AS pub_type,
    p.author_id,
    p.account_owner_id,
    p.media,
    p.media_type::TEXT,
    p.description,
    NULL::TEXT        AS content,
    p.created_at,
    a.username        AS author_username,
    a.full_name       AS author_full_name,
    a.profile_pic     AS author_pic,
    o.username        AS owner_username,
    o.full_name       AS owner_full_name,
    o.profile_pic     AS owner_pic,
    COUNT(DISTINCT l.like_id)              AS likes_count,
    COUNT(DISTINCT c.comment_id)           AS comments_count,
    COUNT(DISTINCT s.share_id)             AS shares_count,
    BOOL_OR(l.user_id = p_user_id)        AS liked_by_me
  FROM public.posts p
  -- Solo de personas que sigue el usuario
  JOIN public.follows f
    ON f.follower_id  = p_user_id
   AND f.following_id = p.author_id
  JOIN public.users a ON a.user_id = p.author_id
  JOIN public.users o ON o.user_id = p.account_owner_id
  LEFT JOIN public.likes    l ON l.post_id = p.post_id
  LEFT JOIN public.comments c ON c.post_id = p.post_id
  LEFT JOIN public.shares   s ON s.post_id = p.post_id
  GROUP BY
    p.post_id, p.media, p.media_type, p.description,
    p.author_id, p.account_owner_id, p.created_at,
    a.username, a.full_name, a.profile_pic,
    o.username, o.full_name, o.profile_pic

  UNION ALL

  -- Fragments de personas que sigue el usuario
  SELECT
    fr.fragment_id    AS id,
    'fragment'::TEXT  AS pub_type,
    fr.author_id,
    fr.account_owner_id,
    NULL::TEXT        AS media,
    NULL::TEXT        AS media_type,
    NULL::TEXT        AS description,
    fr.content,
    fr.created_at,
    a.username        AS author_username,
    a.full_name       AS author_full_name,
    a.profile_pic     AS author_pic,
    o.username        AS owner_username,
    o.full_name       AS owner_full_name,
    o.profile_pic     AS owner_pic,
    COUNT(DISTINCT l.like_id)              AS likes_count,
    COUNT(DISTINCT c.comment_id)           AS comments_count,
    COUNT(DISTINCT s.share_id)             AS shares_count,
    BOOL_OR(l.user_id = p_user_id)        AS liked_by_me
  FROM public.fragments fr
  JOIN public.follows f
    ON f.follower_id  = p_user_id
   AND f.following_id = fr.author_id
  JOIN public.users a ON a.user_id = fr.author_id
  JOIN public.users o ON o.user_id = fr.account_owner_id
  LEFT JOIN public.likes    l ON l.fragment_id = fr.fragment_id
  LEFT JOIN public.comments c ON c.fragment_id = fr.fragment_id
  LEFT JOIN public.shares   s ON s.fragment_id = fr.fragment_id
  GROUP BY
    fr.fragment_id, fr.content,
    fr.author_id, fr.account_owner_id, fr.created_at,
    a.username, a.full_name, a.profile_pic,
    o.username, o.full_name, o.profile_pic

  ORDER BY created_at DESC NULLS LAST
  LIMIT p_limit OFFSET p_offset;

$$;

CREATE OR REPLACE FUNCTION public.get_inbox(p_user_id uuid) RETURNS TABLE(chat_id uuid, is_group boolean, group_name character varying, created_by uuid, created_at timestamp with time zone, last_msg_content text, last_msg_sender uuid, last_msg_at timestamp with time zone, last_msg_username character varying, unread_count bigint)
    LANGUAGE sql STABLE SECURITY DEFINER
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
    )                  AS unread_count
  FROM public.chat_members cm
  JOIN public.chat c
    ON c.chat_id = cm.chat_id
  -- LATERAL: obtiene el último mensaje de cada chat en el mismo JOIN
  LEFT JOIN LATERAL (
    SELECT content, sender_id, created_at
    FROM public.messages
    WHERE chat_id = c.chat_id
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

CREATE OR REPLACE FUNCTION public.get_profile_stats(target_user_id uuid) RETURNS TABLE(followers_count bigint, following_count bigint, friends_count bigint, posts_count bigint, fragments_count bigint)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_catalog'
    AS $$
  SELECT
    (SELECT COUNT(*) FROM follows WHERE following_id = target_user_id) AS followers_count,
    (SELECT COUNT(*) FROM follows WHERE follower_id  = target_user_id) AS following_count,
    (SELECT COUNT(*)
     FROM follows f1
     JOIN follows f2
       ON f1.follower_id  = f2.following_id
      AND f1.following_id = f2.follower_id
     WHERE f1.following_id = target_user_id
    ) AS friends_count,
    (SELECT COUNT(*) FROM posts     WHERE account_owner_id = target_user_id) AS posts_count,
    (SELECT COUNT(*) FROM fragments WHERE account_owner_id = target_user_id) AS fragments_count;
$$;

CREATE OR REPLACE FUNCTION public.get_publication_counts(post_ids uuid[], fragment_ids uuid[], current_user_id uuid) RETURNS TABLE(pub_id uuid, pub_type text, likes_count bigint, comments_count bigint, shares_count bigint, liked_by_me boolean)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_catalog'
    AS $$
  SELECT
    p.post_id AS pub_id,
    'post'    AS pub_type,
    COUNT(DISTINCT l.like_id)            AS likes_count,
    COUNT(DISTINCT c.comment_id)         AS comments_count,
    COUNT(DISTINCT s.share_id)           AS shares_count,
    BOOL_OR(l.user_id = current_user_id) AS liked_by_me
  FROM unnest(post_ids) AS pid(post_id)
  JOIN public.posts p ON p.post_id = pid.post_id
  LEFT JOIN public.likes    l ON l.post_id = p.post_id
  LEFT JOIN public.comments c ON c.post_id = p.post_id
  LEFT JOIN public.shares   s ON s.post_id = p.post_id
  GROUP BY p.post_id

  UNION ALL

  SELECT
    f.fragment_id AS pub_id,
    'fragment'    AS pub_type,
    COUNT(DISTINCT l.like_id)            AS likes_count,
    COUNT(DISTINCT c.comment_id)         AS comments_count,
    COUNT(DISTINCT s.share_id)           AS shares_count,
    BOOL_OR(l.user_id = current_user_id) AS liked_by_me
  FROM unnest(fragment_ids) AS fid(fragment_id)
  JOIN public.fragments f ON f.fragment_id = fid.fragment_id
  LEFT JOIN public.likes    l ON l.fragment_id = f.fragment_id
  LEFT JOIN public.comments c ON c.fragment_id = f.fragment_id
  LEFT JOIN public.shares   s ON s.fragment_id = f.fragment_id
  GROUP BY f.fragment_id;
$$;

CREATE OR REPLACE FUNCTION public.get_users_with_relationship(user_ids uuid[], current_user_id uuid) RETURNS TABLE(user_id uuid, full_name character varying, username character varying, profile_pic text, i_follow_them boolean, is_friend boolean)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_catalog'
    AS $$
  SELECT
    u.user_id,
    u.full_name,
    u.username,
    u.profile_pic,
    EXISTS (
      SELECT 1 FROM follows
      WHERE follower_id  = current_user_id
        AND following_id = u.user_id
    ) AS i_follow_them,
    EXISTS (
      SELECT 1 FROM follows f1
      JOIN follows f2
        ON f1.follower_id  = f2.following_id
       AND f1.following_id = f2.follower_id
      WHERE f1.follower_id  = current_user_id
        AND f1.following_id = u.user_id
    ) AS is_friend
  FROM public.users u
  WHERE u.user_id = ANY(user_ids);
$$;

CREATE OR REPLACE FUNCTION public.search_users(search_query text, current_user_id uuid, result_limit integer DEFAULT 20) RETURNS TABLE(user_id uuid, full_name character varying, username character varying, profile_pic text, i_follow_them boolean, is_friend boolean)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_catalog'
    AS $$
  SELECT
    u.user_id,
    u.full_name,
    u.username,
    u.profile_pic,
    EXISTS (
      SELECT 1 FROM follows
      WHERE follower_id  = current_user_id
        AND following_id = u.user_id
    ) AS i_follow_them,
    EXISTS (
      SELECT 1 FROM follows f1
      JOIN follows f2
        ON f1.follower_id  = f2.following_id
       AND f1.following_id = f2.follower_id
      WHERE f1.follower_id  = current_user_id
        AND f1.following_id = u.user_id
    ) AS is_friend
  FROM public.users u
  WHERE
    u.user_id <> current_user_id
    AND (
      u.username  ILIKE '%' || search_query || '%'
      OR u.full_name ILIKE '%' || search_query || '%'
    )
    AND u.user_id NOT IN (
      SELECT blocked_id FROM blocks WHERE blocker_id = current_user_id
      UNION
      SELECT blocker_id FROM blocks WHERE blocked_id = current_user_id
    )
  ORDER BY
    -- Priorizar coincidencias exactas de username
    CASE WHEN u.username = search_query THEN 0 ELSE 1 END,
    u.full_name ASC
  LIMIT result_limit;
$$;

CREATE OR REPLACE FUNCTION public.toggle_like(p_user_id uuid, p_post_id uuid DEFAULT NULL::uuid, p_fragment_id uuid DEFAULT NULL::uuid) RETURNS TABLE(liked boolean, likes_count bigint)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_catalog'
    AS $$
DECLARE
  v_liked BOOLEAN;
BEGIN
  -- Validar que exactamente uno de los dos es NOT NULL
  IF (p_post_id IS NULL) = (p_fragment_id IS NULL) THEN
    RAISE EXCEPTION 'Especifica exactamente uno: p_post_id o p_fragment_id';
  END IF;
 
  IF p_post_id IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM likes WHERE user_id = p_user_id AND post_id = p_post_id
    ) THEN
      DELETE FROM likes WHERE user_id = p_user_id AND post_id = p_post_id;
      v_liked := FALSE;
    ELSE
      INSERT INTO likes (user_id, post_id) VALUES (p_user_id, p_post_id);
      v_liked := TRUE;
    END IF;
    RETURN QUERY SELECT v_liked, COUNT(*) FROM likes WHERE post_id = p_post_id;
  ELSE
    IF EXISTS (
      SELECT 1 FROM likes WHERE user_id = p_user_id AND fragment_id = p_fragment_id
    ) THEN
      DELETE FROM likes WHERE user_id = p_user_id AND fragment_id = p_fragment_id;
      v_liked := FALSE;
    ELSE
      INSERT INTO likes (user_id, fragment_id) VALUES (p_user_id, p_fragment_id);
      v_liked := TRUE;
    END IF;
    RETURN QUERY SELECT v_liked, COUNT(*) FROM likes WHERE fragment_id = p_fragment_id;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_total_unread_messages(p_user_id uuid) RETURNS bigint
    LANGUAGE sql STABLE SECURITY DEFINER
    AS $$
  SELECT COUNT(m.message_id)
  FROM public.chat_members cm
  JOIN public.messages m
    ON m.chat_id    = cm.chat_id
  WHERE cm.user_id   = p_user_id
    AND m.is_read    = false
    AND m.sender_id <> p_user_id;
$$;

DROP FUNCTION public.is_banned(uuid);
