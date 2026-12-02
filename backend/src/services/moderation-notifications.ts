import type { Queryable } from '../db/with-user.js';
import { REPORT_TARGETS } from '../helpers/resolve-target.js';

export type AuthorNotice = 'hide_content' | 'warn' | 'suspend' | 'ban';

const CONTENT_COLUMN: Partial<Record<REPORT_TARGETS, string>> = {
    [REPORT_TARGETS.post]: 'post',
    [REPORT_TARGETS.fragment]: 'fragment',
    [REPORT_TARGETS.message]: 'message',
};

const NOTIFY_AUTHOR_SQL = `
    INSERT INTO public.notifications (user_id, type, moderation_action, post_id, fragment_id, message_id)
    VALUES ($1, 'moderation', $2,
            CASE WHEN $3 = 'post' THEN $4::uuid END,
            CASE WHEN $3 = 'fragment' THEN $4::uuid END,
            CASE WHEN $3 = 'message' THEN $4::uuid END)`;

const NOTIFY_REPORTERS_SQL = `
    INSERT INTO public.notifications (user_id, type)
    SELECT DISTINCT reporter, 'report_reviewed'::public.notification_type
    FROM unnest($1::uuid[]) AS reporter
    WHERE reporter IS NOT NULL`;

export async function notifyAuthor(
    tx: Queryable,
    authorId: string,
    action: AuthorNotice,
    content?: { type: REPORT_TARGETS; id: string }
) {
    const column =
        action === 'hide_content' && content
            ? (CONTENT_COLUMN[content.type] ?? null)
            : null;
    await tx.query(NOTIFY_AUTHOR_SQL, [
        authorId,
        action,
        column,
        column ? content!.id : null,
    ]);
}

export async function notifyReporters(tx: Queryable, reporterIds: string[]) {
    if (reporterIds.length === 0) return;
    await tx.query(NOTIFY_REPORTERS_SQL, [reporterIds]);
}
