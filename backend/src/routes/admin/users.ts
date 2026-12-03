import { Router, type Response } from 'express';
import { z } from 'zod';
import type { Database, Queryable } from '../../db/with-user.js';
import { HttpError, REPORT_TARGETS } from '../../helpers/resolve-target.js';
import type { EvidenceReader } from '../../services/evidence-reader.js';
import { logModerationAction } from '../../services/moderation-log.js';
import {
    ModerationSyncError,
    skipModerationSync,
    type SyncModeration,
} from '../../services/moderation-sync.js';

const userIdSchema = z.uuid();
const restoreUserBody = z.strictObject({
    notes: z.string().trim().min(1).max(1000),
});
const restoreContentBody = z.strictObject({
    notes: z.string().trim().max(1000).optional(),
});
const contentTypeSchema = z.enum(['post', 'fragment', 'comment', 'message']);

interface ProfileRow {
    user_id: string;
    username: string;
    full_name: string;
    profile_pic: string | null;
    created_at: Date;
    account_status: 'active' | 'suspended' | 'banned';
    suspended_until: Date | null;
}

interface CountsRow {
    reports_received: number;
    reports_received_targets: number;
    reports_made: number;
    reports_made_dismissed: number;
}

interface TimelineRow {
    action_id: string;
    action: 'warn' | 'suspend' | 'ban' | 'restore';
    created_at: Date;
    moderator_id: string;
    moderator_username: string | null;
    report_id: string | null;
    notes: string | null;
    suspend_until: Date | null;
}

const PROFILE_SQL = `
    SELECT user_id, username, full_name, profile_pic, created_at, account_status, suspended_until
    FROM public.users
    WHERE user_id = $1`;

const PROFILE_FOR_UPDATE_SQL = `${PROFILE_SQL} FOR UPDATE`;

const COUNTS_SQL = `
    WITH received AS (
        SELECT r.report_id, r.target_type, r.target_id
        FROM public.reports r
        LEFT JOIN public.posts p ON r.target_type = 'post' AND p.post_id = r.target_id
        LEFT JOIN public.fragments f ON r.target_type = 'fragment' AND f.fragment_id = r.target_id
        LEFT JOIN public.comments c ON r.target_type = 'comment' AND c.comment_id = r.target_id
        LEFT JOIN public.messages m ON r.target_type = 'message' AND m.message_id = r.target_id
        WHERE COALESCE(p.author_id, f.author_id, c.user_id, m.sender_id,
                       CASE WHEN r.target_type = 'profile' THEN r.target_id END, r.target_author_id) = $1
    )
    SELECT
        (SELECT count(*)::int FROM received) AS reports_received,
        (SELECT count(DISTINCT (target_type, target_id))::int FROM received) AS reports_received_targets,
        (SELECT count(*)::int FROM public.reports WHERE reporter_id = $1) AS reports_made,
        (SELECT count(*)::int FROM public.reports WHERE reporter_id = $1 AND status = 'dismissed') AS reports_made_dismissed`;

const TIMELINE_SQL = `
    SELECT a.action_id, a.action, a.created_at, a.moderator_id, u.username AS moderator_username,
           a.report_id, a.notes, a.suspend_until
    FROM public.moderation_actions a
    LEFT JOIN public.users u ON u.user_id = a.moderator_id
    WHERE a.target_type = 'profile' AND a.target_id = $1
      AND a.action IN ('warn', 'suspend', 'ban', 'restore')
    ORDER BY a.created_at DESC
    LIMIT 50`;

const LAST_SANCTION_SQL = `
    SELECT moderator_id
    FROM public.moderation_actions
    WHERE target_type = $1 AND target_id = $2 AND action = ANY($3::public.mod_action[])
    ORDER BY created_at DESC
    LIMIT 1`;

const HIDDEN_CONTENT_SQL: Record<z.infer<typeof contentTypeSchema>, string> = {
    post: 'UPDATE public.posts SET hidden_at = NULL WHERE post_id = $1 AND hidden_at IS NOT NULL RETURNING post_id',
    fragment:
        'UPDATE public.fragments SET hidden_at = NULL WHERE fragment_id = $1 AND hidden_at IS NOT NULL RETURNING fragment_id',
    comment:
        'UPDATE public.comments SET hidden_at = NULL WHERE comment_id = $1 AND hidden_at IS NOT NULL RETURNING comment_id',
    message:
        'UPDATE public.messages SET hidden_at = NULL WHERE message_id = $1 AND hidden_at IS NOT NULL RETURNING message_id',
};

const SEARCH_LIMIT = 20;

const searchQuery = z.strictObject({
    q: z.string().trim().min(2).max(50).optional(),
    status: z.enum(['active', 'suspended', 'banned']).optional(),
});

interface SearchRow {
    user_id: string;
    username: string;
    full_name: string;
    profile_pic: string | null;
    account_status: string;
    created_at: Date;
    last_active_at: Date;
    reports_received: number;
}

const SEARCH_SQL = `
    SELECT u.user_id, u.username, u.full_name, u.profile_pic, u.account_status, u.created_at,
           GREATEST(
               u.updated_at,
               (SELECT max(created_at) FROM public.posts WHERE author_id = u.user_id),
               (SELECT max(created_at) FROM public.comments WHERE user_id = u.user_id),
               (SELECT max(created_at) FROM public.messages WHERE sender_id = u.user_id)
           ) AS last_active_at,
           (SELECT count(*)::int
            FROM public.reports r
            LEFT JOIN public.posts p ON r.target_type = 'post' AND p.post_id = r.target_id
            LEFT JOIN public.fragments f ON r.target_type = 'fragment' AND f.fragment_id = r.target_id
            LEFT JOIN public.comments c ON r.target_type = 'comment' AND c.comment_id = r.target_id
            LEFT JOIN public.messages m ON r.target_type = 'message' AND m.message_id = r.target_id
            WHERE COALESCE(p.author_id, f.author_id, c.user_id, m.sender_id,
                           CASE WHEN r.target_type = 'profile' THEN r.target_id END, r.target_author_id) = u.user_id
           ) AS reports_received
    FROM public.users u
    WHERE ($1::text IS NULL OR u.username ILIKE $1 ESCAPE '!' OR u.full_name ILIKE $1 ESCAPE '!')
      AND ($2::public.account_status IS NULL OR u.account_status = $2)
    ORDER BY
        CASE WHEN $3::text IS NOT NULL AND lower(u.username) = lower($3) THEN 0 ELSE 1 END,
        CASE WHEN $3::text IS NULL THEN u.created_at END DESC,
        u.username
    LIMIT $4`;

const TOTAL_USERS_SQL = 'SELECT count(*)::int AS total FROM public.users';

const likePattern = (text: string) =>
    `%${text.replace(/[!%_]/g, (char) => `!${char}`)}%`;

const hiddenQuery = z.strictObject({
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
});

const hiddenCursor = z.object({
    hiddenAt: z.string().min(1).max(64),
    id: z.uuid(),
});

interface HiddenRow {
    type: 'post' | 'fragment' | 'comment' | 'message';
    id: string;
    hidden_at: Date;
    cursor_ts: string;
    text: string | null;
    media: string | null;
    owner_username: string | null;
    hidden_by_id: string | null;
    hidden_by_username: string | null;
    report_id: string | null;
}

const HIDDEN_SQL = `
    WITH hidden AS (
        SELECT 'post'::public.report_target AS type, post_id AS id, hidden_at,
               description AS text, media, account_owner_id AS owner_id
        FROM public.posts WHERE author_id = $1 AND hidden_at IS NOT NULL
        UNION ALL
        SELECT 'fragment', fragment_id, hidden_at, content, NULL, account_owner_id
        FROM public.fragments WHERE author_id = $1 AND hidden_at IS NOT NULL
        UNION ALL
        SELECT 'comment', comment_id, hidden_at, content, NULL, NULL
        FROM public.comments WHERE user_id = $1 AND hidden_at IS NOT NULL
        UNION ALL
        SELECT 'message', message_id, hidden_at, content, NULL, NULL
        FROM public.messages WHERE sender_id = $1 AND hidden_at IS NOT NULL
    )
    SELECT h.type, h.id, h.hidden_at, h.hidden_at::text AS cursor_ts, h.text, h.media,
           owner.username AS owner_username,
           moderator.user_id AS hidden_by_id, moderator.username AS hidden_by_username,
           hide.report_id
    FROM hidden h
    LEFT JOIN public.users owner ON owner.user_id = h.owner_id
    LEFT JOIN LATERAL (
        SELECT a.moderator_id, a.report_id
        FROM public.moderation_actions a
        WHERE a.target_type = h.type AND a.target_id = h.id AND a.action = 'hide_content'
        ORDER BY a.created_at DESC
        LIMIT 1
    ) hide ON true
    LEFT JOIN public.users moderator ON moderator.user_id = hide.moderator_id
    WHERE $2::timestamptz IS NULL OR (h.hidden_at, h.id) < ($2::timestamptz, $3::uuid)
    ORDER BY h.hidden_at DESC, h.id DESC
    LIMIT $4`;

const USER_EXISTS_SQL = 'SELECT 1 FROM public.users WHERE user_id = $1';

const EXCERPT_LENGTH = 140;

const excerpt = (text: string | null) =>
    text && text.length > EXCERPT_LENGTH
        ? `${text.slice(0, EXCERPT_LENGTH - 1)}…`
        : text;

function decodeHiddenCursor(value: string | undefined) {
    if (!value) return null;
    const [hiddenAt, id] = Buffer.from(value, 'base64url')
        .toString('utf8')
        .split('|');
    const parsed = hiddenCursor.safeParse({ hiddenAt, id });
    return parsed.success && !Number.isNaN(Date.parse(parsed.data.hiddenAt))
        ? parsed.data
        : undefined;
}

const iso = (date: Date | null) => date?.toISOString() ?? null;

function toTimeline(row: TimelineRow) {
    return {
        id: row.action_id,
        action: row.action,
        created_at: row.created_at.toISOString(),
        moderator: { id: row.moderator_id, username: row.moderator_username },
        report_id: row.report_id,
        notes: row.notes,
        suspend_until: iso(row.suspend_until),
    };
}

export function adminUsersRouter({
    db,
    evidence,
    syncModeration = skipModerationSync,
}: {
    db: Pick<Database, 'withSystem'>;
    evidence?: Pick<EvidenceReader, 'mediaUrl'>;
    syncModeration?: SyncModeration;
}): Router {
    const router = Router();

    async function lastActor(
        tx: Queryable,
        targetType: REPORT_TARGETS,
        targetId: string,
        actions: string[]
    ) {
        const { rows } = await tx.query<{ moderator_id: string }>(
            LAST_SANCTION_SQL,
            [targetType, targetId, actions]
        );
        return rows[0]?.moderator_id ?? null;
    }

    const sendError = (res: Response, error: unknown) => {
        if (error instanceof HttpError) {
            res.status(error.status).json({ error: error.code });
            return true;
        }
        if (error instanceof ModerationSyncError) {
            res.req.log.error(
                { err: error },
                'moderation sync to supabase failed'
            );
            res.status(503).json({ error: 'MODERATION_SYNC_UNAVAILABLE' });
            return true;
        }
        return false;
    };

    router.get('/users', async (req, res, next) => {
        const query = searchQuery.safeParse(req.query);
        if (!query.success) {
            res.status(400).json({
                error: 'VALIDATION_ERROR',
                issues: query.error.issues,
            });
            return;
        }
        const { q, status } = query.data;

        try {
            const { rows, total } = await db.withSystem(async (tx) => {
                const found = await tx.query<SearchRow>(SEARCH_SQL, [
                    q ? likePattern(q) : null,
                    status ?? null,
                    q ?? null,
                    SEARCH_LIMIT + 1,
                ]);
                const count = await tx.query<{ total: number }>(
                    TOTAL_USERS_SQL
                );
                return { rows: found.rows, total: count.rows[0]?.total ?? 0 };
            });

            res.json({
                users: rows.slice(0, SEARCH_LIMIT).map((row) => ({
                    id: row.user_id,
                    username: row.username,
                    full_name: row.full_name,
                    avatar_url: row.profile_pic,
                    account_status: row.account_status,
                    created_at: row.created_at.toISOString(),
                    last_active_at: row.last_active_at.toISOString(),
                    reports_received: row.reports_received,
                })),
                has_more: rows.length > SEARCH_LIMIT,
                total_accounts: total,
            });
        } catch (error) {
            next(error);
        }
    });

    router.get('/users/:id', async (req, res, next) => {
        const userId = userIdSchema.safeParse(req.params.id);
        if (!userId.success) {
            res.status(400).json({ error: 'VALIDATION_ERROR' });
            return;
        }

        try {
            const found = await db.withSystem(async (tx) => {
                const profile = await tx.query<ProfileRow>(PROFILE_SQL, [
                    userId.data,
                ]);
                const user = profile.rows[0];
                if (!user) return null;
                const counts = await tx.query<CountsRow>(COUNTS_SQL, [
                    userId.data,
                ]);
                const timeline = await tx.query<TimelineRow>(TIMELINE_SQL, [
                    userId.data,
                ]);
                return {
                    user,
                    counts: counts.rows[0]!,
                    timeline: timeline.rows,
                };
            });

            if (!found) {
                res.status(404).json({ error: 'NOT_FOUND' });
                return;
            }

            const { user, counts, timeline } = found;
            const sanctionAction =
                user.account_status === 'banned' ? 'ban' : 'suspend';
            const activeSanction =
                user.account_status === 'active'
                    ? null
                    : (timeline.find(
                          (event) => event.action === sanctionAction
                      ) ?? null);

            res.json({
                id: user.user_id,
                username: user.username,
                full_name: user.full_name,
                avatar_url: user.profile_pic,
                created_at: user.created_at.toISOString(),
                account_status: user.account_status,
                suspended_until: iso(user.suspended_until),
                active_sanction: activeSanction
                    ? toTimeline(activeSanction)
                    : null,
                counts: {
                    reports_received: counts.reports_received,
                    reports_received_targets: counts.reports_received_targets,
                    reports_made: counts.reports_made,
                    reports_made_dismissed: counts.reports_made_dismissed,
                    sanctions: timeline.filter(
                        (event) => event.action !== 'restore'
                    ).length,
                },
                timeline: timeline.map(toTimeline),
            });
        } catch (error) {
            next(error);
        }
    });

    router.get('/users/:id/hidden-content', async (req, res, next) => {
        const userId = userIdSchema.safeParse(req.params.id);
        const query = hiddenQuery.safeParse(req.query);
        const cursor = query.success
            ? decodeHiddenCursor(query.data.cursor)
            : undefined;
        if (!userId.success || !query.success || cursor === undefined) {
            res.status(400).json({ error: 'VALIDATION_ERROR' });
            return;
        }
        const { limit } = query.data;

        try {
            const rows = await db.withSystem(async (tx) => {
                const exists = await tx.query(USER_EXISTS_SQL, [userId.data]);
                if (!exists.rows[0]) return null;
                const found = await tx.query<HiddenRow>(HIDDEN_SQL, [
                    userId.data,
                    cursor?.hiddenAt ?? null,
                    cursor?.id ?? null,
                    limit + 1,
                ]);
                return found.rows;
            });

            if (!rows) {
                res.status(404).json({ error: 'NOT_FOUND' });
                return;
            }

            const page = rows.slice(0, limit);
            const last = page.at(-1);
            const items = await Promise.all(
                page.map(async (row) => ({
                    type: row.type,
                    id: row.id,
                    hidden_at: row.hidden_at.toISOString(),
                    excerpt: excerpt(row.text),
                    media_url: evidence
                        ? await evidence.mediaUrl(row.media).catch(() => null)
                        : null,
                    account_owner: row.owner_username
                        ? { username: row.owner_username }
                        : null,
                    hidden_by: row.hidden_by_id
                        ? {
                              id: row.hidden_by_id,
                              username: row.hidden_by_username,
                          }
                        : null,
                    report_id: row.report_id,
                }))
            );

            res.json({
                items,
                next_cursor:
                    rows.length > limit && last
                        ? Buffer.from(`${last.cursor_ts}|${last.id}`).toString(
                              'base64url'
                          )
                        : null,
            });
        } catch (error) {
            next(error);
        }
    });

    router.post('/users/:id/restore', async (req, res, next) => {
        const userId = userIdSchema.safeParse(req.params.id);
        const body = restoreUserBody.safeParse(req.body);
        if (!userId.success || !body.success) {
            res.status(400).json({ error: 'VALIDATION_ERROR' });
            return;
        }
        const moderatorId = req.user!.id;

        try {
            await db.withSystem(async (tx) => {
                const { rows } = await tx.query<ProfileRow>(
                    PROFILE_FOR_UPDATE_SQL,
                    [userId.data]
                );
                const user = rows[0];
                if (!user) throw new HttpError(404, 'NOT_FOUND');
                if (user.account_status === 'active') {
                    throw new HttpError(409, 'NOT_SANCTIONED');
                }

                const appliedBy = await lastActor(
                    tx,
                    REPORT_TARGETS.profile,
                    userId.data,
                    ['suspend', 'ban']
                );
                if (
                    req.staffRole !== 'admin' &&
                    appliedBy &&
                    appliedBy !== moderatorId
                ) {
                    throw new HttpError(403, 'ONLY_ADMIN_CAN_RESTORE');
                }

                await tx.query(
                    `UPDATE public.users SET account_status = 'active', suspended_until = NULL
                     WHERE user_id = $1`,
                    [userId.data]
                );
                await syncModeration({
                    kind: 'account',
                    userId: userId.data,
                    status: 'active',
                    suspendedUntil: null,
                });
                await logModerationAction(tx, {
                    moderatorId,
                    action: 'restore',
                    targetType: REPORT_TARGETS.profile,
                    targetId: userId.data,
                    notes: body.data.notes,
                });
            });

            res.json({ id: userId.data, account_status: 'active' });
        } catch (error) {
            if (!sendError(res, error)) next(error);
        }
    });

    router.post('/content/:type/:id/restore', async (req, res, next) => {
        const type = contentTypeSchema.safeParse(req.params.type);
        const contentId = userIdSchema.safeParse(req.params.id);
        const body = restoreContentBody.safeParse(req.body ?? {});
        if (!type.success || !contentId.success || !body.success) {
            res.status(400).json({ error: 'VALIDATION_ERROR' });
            return;
        }
        const moderatorId = req.user!.id;
        const targetType = type.data as REPORT_TARGETS;

        try {
            await db.withSystem(async (tx) => {
                const hiddenBy = await lastActor(
                    tx,
                    targetType,
                    contentId.data,
                    ['hide_content']
                );
                if (
                    req.staffRole !== 'admin' &&
                    hiddenBy &&
                    hiddenBy !== moderatorId
                ) {
                    throw new HttpError(403, 'ONLY_ADMIN_CAN_RESTORE');
                }

                const { rows } = await tx.query(HIDDEN_CONTENT_SQL[type.data], [
                    contentId.data,
                ]);
                if (!rows[0]) throw new HttpError(404, 'NOT_HIDDEN');
                await syncModeration({
                    kind: 'content',
                    type: type.data,
                    id: contentId.data,
                    hiddenAt: null,
                });

                await logModerationAction(tx, {
                    moderatorId,
                    action: 'restore',
                    targetType,
                    targetId: contentId.data,
                    notes: body.data.notes,
                });
            });

            res.json({ type: type.data, id: contentId.data, hidden: false });
        } catch (error) {
            if (!sendError(res, error)) next(error);
        }
    });

    return router;
}
