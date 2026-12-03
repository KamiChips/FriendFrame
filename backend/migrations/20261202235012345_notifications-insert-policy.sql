-- Up Migration

DROP POLICY "notifications: insert system" ON public.notifications;

CREATE POLICY "notifications: insert as actor" ON public.notifications
    FOR INSERT TO authenticated
    WITH CHECK (actor_id = (SELECT auth.uid()));

CREATE POLICY "notifications: insert system" ON public.notifications
    FOR INSERT TO app_system
    WITH CHECK (true);

REVOKE UPDATE ON public.notifications FROM authenticated;
GRANT UPDATE (is_read) ON public.notifications TO authenticated;

-- Down Migration

REVOKE UPDATE (is_read) ON public.notifications FROM authenticated;
GRANT UPDATE ON public.notifications TO authenticated;

DROP POLICY "notifications: insert system" ON public.notifications;
DROP POLICY "notifications: insert as actor" ON public.notifications;

CREATE POLICY "notifications: insert system" ON public.notifications FOR INSERT WITH CHECK (true);
