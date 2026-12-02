import { Router } from 'express';
import { z } from 'zod';
import type { Database } from '../../db/with-user.js';
import type { RequireRole } from '../../middleware/require-role.js';

const ACTIONS = [
    'claim',
    'view_evidence',
    'dismiss',
    'hide_content',
    'warn',
    'suspend',
    'ban',
    'restore',
    'grant_role',
    'revoke_role',
] as const;

const cursorSchema = z.object({
    createdAt: z.string().min(1).max(64),
    id: z.uuid(),
});

const auditQuery = z.strictObject({
    moderator_id: z.uuid().optional(),
    action: z.enum(ACTIONS).optional(),
    from: z.iso.datetime({ offset: true }).optional(),
    to: z.iso.datetime({ offset: true }).optional(),
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(25),
});

interface AuditRow {
    action_id: string;
    action: string;
    created_at: Date;
    cursor_ts: string;
    moderator_id: string;
    moderator_username: string | null;
    target_type: string;
    target_id: string;
    target_username: string | null;
    report_id: string | null;
    notes: string | null;
    role: string | null;
    suspend_until: Date | null;
}

interface TotalsRow {
    total: number;
    oldest: Date | null;
    newest: Date | null;
}

const FILTERS = `
    ($1::uuid IS NULL OR a.moderator_id = $1)
    AND ($2::public.mod_action IS NULL OR a.action = $2)
    AND ($3::timestamptz IS NULL OR a.created_at >= $3)
    AND ($4::timestamptz IS NULL OR a.created_at < $4)`;

const PAGE_SQL = `
    SELECT a.action_id, a.action, a.created_at, a.created_at::text AS cursor_ts,
           a.moderator_id, moderator.username AS moderator_username,
           a.target_type, a.target_id, target.username AS target_username,
           a.report_id, a.notes, a.role, a.suspend_until
    FROM public.moderation_actions a
    LEFT JOIN public.users moderator ON moderator.user_id = a.moderator_id
    LEFT JOIN public.posts p ON a.target_type = 'post' AND p.post_id = a.target_id
    LEFT JOIN public.fragments f ON a.target_type = 'fragment' AND f.fragment_id = a.target_id
    LEFT JOIN public.comments c ON a.target_type = 'comment' AND c.comment_id = a.target_id
    LEFT JOIN public.messages m ON a.target_type = 'message' AND m.message_id = a.target_id
    LEFT JOIN public.users target ON target.user_id = COALESCE(
        p.author_id, f.author_id, c.user_id, m.sender_id,
        CASE WHEN a.target_type = 'profile' THEN a.target_id END)
    WHERE ${FILTERS}
      AND ($5::timestamptz IS NULL OR (a.created_at, a.action_id) < ($5::timestamptz, $6::uuid))
    ORDER BY a.created_at DESC, a.action_id DESC
    LIMIT $7`;

const TOTALS_SQL = `
    SELECT count(*)::int AS total, min(a.created_at) AS oldest, max(a.created_at) AS newest
    FROM public.moderation_actions a
    WHERE ${FILTERS}`;

function decodeCursor(value: string | undefined) {
    if (!value) return null;
    const [createdAt, id] = Buffer.from(value, 'base64url')
        .toString('utf8')
        .split('|');
    const parsed = cursorSchema.safeParse({ createdAt, id });
    return parsed.success && !Number.isNaN(Date.parse(parsed.data.createdAt))
        ? parsed.data
        : undefined;
}

const iso = (date: Date | null) => date?.toISOString() ?? null;

export function auditRouter({
    db,
    requireRole,
}: {
    db: Pick<Database, 'withSystem'>;
    requireRole: RequireRole;
}): Router {
    const router = Router();

    router.get('/audit', requireRole('admin'), async (req, res, next) => {
        const query = auditQuery.safeParse(req.query);
        const cursor = query.success
            ? decodeCursor(query.data.cursor)
            : undefined;
        if (!query.success || cursor === undefined) {
            res.status(400).json({ error: 'VALIDATION_ERROR' });
            return;
        }

        const { moderator_id, action, from, to, limit } = query.data;
        const filters = [
            moderator_id ?? null,
            action ?? null,
            from ?? null,
            to ?? null,
        ];

        try {
            const { rows, totals } = await db.withSystem(async (tx) => {
                const page = await tx.query<AuditRow>(PAGE_SQL, [
                    ...filters,
                    cursor?.createdAt ?? null,
                    cursor?.id ?? null,
                    limit + 1,
                ]);
                const counts = await tx.query<TotalsRow>(TOTALS_SQL, filters);
                return { rows: page.rows, totals: counts.rows[0] };
            });

            const entries = rows.slice(0, limit);
            const last = entries.at(-1);
            res.json({
                entries: entries.map((row) => ({
                    id: row.action_id,
                    action: row.action,
                    created_at: row.created_at.toISOString(),
                    moderator: {
                        id: row.moderator_id,
                        username: row.moderator_username,
                    },
                    target: {
                        type: row.target_type,
                        id: row.target_id,
                        username: row.target_username,
                    },
                    report_id: row.report_id,
                    notes: row.notes,
                    role: row.role,
                    suspend_until: iso(row.suspend_until),
                })),
                next_cursor:
                    rows.length > limit && last
                        ? Buffer.from(
                              `${last.cursor_ts}|${last.action_id}`
                          ).toString('base64url')
                        : null,
                total: totals?.total ?? 0,
                range: {
                    from: iso(totals?.oldest ?? null),
                    to: iso(totals?.newest ?? null),
                },
            });
        } catch (error) {
            next(error);
        }
    });

    return router;
}
