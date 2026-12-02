SELECT 'blocks' AS tabla, count(*) AS filas FROM public.blocks
UNION ALL SELECT 'chat',                       count(*) FROM public.chat
UNION ALL SELECT 'chat_members',               count(*) FROM public.chat_members
UNION ALL SELECT 'comments',                   count(*) FROM public.comments
UNION ALL SELECT 'device_tokens',              count(*) FROM public.device_tokens
UNION ALL SELECT 'email_verification_retries', count(*) FROM public.email_verification_retries
UNION ALL SELECT 'follows',                    count(*) FROM public.follows
UNION ALL SELECT 'fragments',                  count(*) FROM public.fragments
UNION ALL SELECT 'likes',                      count(*) FROM public.likes
UNION ALL SELECT 'messages',                   count(*) FROM public.messages
UNION ALL SELECT 'notifications',              count(*) FROM public.notifications
UNION ALL SELECT 'posts',                      count(*) FROM public.posts
UNION ALL SELECT 'shares',                     count(*) FROM public.shares
UNION ALL SELECT 'users',                      count(*) FROM public.users
ORDER BY tabla;