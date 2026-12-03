import { Router } from 'express';
import { z } from 'zod';
import type { Database } from '../../db/with-user.js';
import type { REPORT_TARGETS } from '../../helpers/resolve-target.js';
import { logModerationAction } from '../../services/moderation-log.js';

const cursorSchema = z
    .string()
    .max(200)
    .transform((value, ctx) => {
        const [createdAt, reportId] = Buffer.from(value, 'base64url')
            .toString('utf8')
            .split('|');
        const parsed = z
            .object({
                createdAt: z.string().min(1).max(64),
                reportId: z.uuid(),
            })
            .safeParse({ createdAt, reportId });
        if (
            !parsed.success ||
            Number.isNaN(Date.parse(parsed.data.createdAt))
        ) {
            ctx.addIssue({ code: 'custom', message: 'Invalid cursor' });
            return z.NEVER;
        }
        return parsed.data;
    });

const queueQuery = z.strictObject({
    status: z
        .string()
        .max(64)
        .transform((value) => [...new Set(value.split(','))])
        .pipe(
            z
                .array(
                    z.enum(['pending', 'in_review', 'resolved', 'dismissed'])
                )
                .min(1)
        )
        .optional(),
    target_type: z
        .enum(['post', 'fragment', 'comment', 'message', 'profile'])
        .optional(),
    reason: z
        .enum([
            'spam',
            'scam',
            'false account',
            'bullying',
            'hate speech',
            'explicit content',
        ])
        .optional(),
    assigned_to: z.literal('me').optional(),
    since: z.iso.datetime({ offset: true }).optional(),
    cursor: cursorSchema.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(25),
});

interface QueueRow {
    report_id: string;
    target_type: string;
    target_id: string;
    reason: string;
    status: string;
    created_at: Date;
    cursor_ts: string;
    reporter_username: string | null;
    owner_id: string | null;
    owner_username: string | null;
    owner_full_name: string | null;
    owner_avatar: string | null;
    assignee_id: string | null;
    assignee_username: string | null;
    target_report_count: number;
}

const FILTERS = `
    ($1::public.report_status[] IS NULL OR r.status = ANY($1::public.report_status[]))
    AND ($2::public.report_target IS NULL OR r.target_type = $2)
    AND ($3::public.report_reason IS NULL OR r.reason = $3)
    AND ($4::uuid IS NULL OR r.assigned_to = $4)
    AND ($5::timestamptz IS NULL OR r.created_at > $5)`;

const PAGE_SQL = `
    SELECT r.report_id, r.target_type, r.target_id, r.reason, r.status, r.created_at,
           r.created_at::text AS cursor_ts,
           reporter.username AS reporter_username,
           owner.user_id AS owner_id, owner.username AS owner_username,
           owner.full_name AS owner_full_name, owner.profile_pic AS owner_avatar,
           assignee.user_id AS assignee_id, assignee.username AS assignee_username,
           (SELECT count(*)::int FROM public.reports same
            WHERE same.target_type = r.target_type AND same.target_id = r.target_id) AS target_report_count
    FROM public.reports r
    LEFT JOIN public.posts p ON r.target_type = 'post' AND p.post_id = r.target_id
    LEFT JOIN public.fragments f ON r.target_type = 'fragment' AND f.fragment_id = r.target_id
    LEFT JOIN public.comments c ON r.target_type = 'comment' AND c.comment_id = r.target_id
    LEFT JOIN public.messages m ON r.target_type = 'message' AND m.message_id = r.target_id
    LEFT JOIN public.users owner ON owner.user_id = COALESCE(
        p.author_id, f.author_id, c.user_id, m.sender_id,
        CASE WHEN r.target_type = 'profile' THEN r.target_id END, r.target_author_id)
    LEFT JOIN public.users reporter ON reporter.user_id = r.reporter_id
    LEFT JOIN public.users assignee ON assignee.user_id = r.assigned_to
    WHERE ${FILTERS}
      AND ($6::timestamptz IS NULL OR (r.created_at, r.report_id) < ($6::timestamptz, $7::uuid))
    ORDER BY r.created_at DESC, r.report_id DESC
    LIMIT $8`;

const COUNTS_SQL = `
    SELECT
        (SELECT count(*)::int FROM public.reports r WHERE ${FILTERS}) AS total,
        (SELECT count(*)::int FROM public.reports WHERE status IN ('pending', 'in_review')) AS open_count`;

const encodeCursor = (row: QueueRow) =>
    Buffer.from(`${row.cursor_ts}|${row.report_id}`).toString('base64url');

function toReport(row: QueueRow) {
    return {
        report_id: row.report_id,
        target_type: row.target_type,
        target_id: row.target_id,
        reason: row.reason,
        status: row.status,
        created_at: row.created_at.toISOString(),
        reporter: row.reporter_username
            ? { username: row.reporter_username }
            : null,
        target_owner: row.owner_id
            ? {
                  id: row.owner_id,
                  username: row.owner_username,
                  full_name: row.owner_full_name,
                  avatar_url: row.owner_avatar,
              }
            : null,
        target_report_count: row.target_report_count,
        assigned_to: row.assignee_id
            ? { id: row.assignee_id, username: row.assignee_username }
            : null,
    };
}

const reportIdSchema = z.uuid();

interface ClaimRow {
    report_id: string;
    target_type: REPORT_TARGETS;
    target_id: string;
}

interface CurrentClaimRow {
    status: string;
    assignee_id: string | null;
    assignee_username: string | null;
}

type ClaimResult =
    | { outcome: 'claimed' | 'already_mine' }
    | { outcome: 'not_found' }
    | { outcome: 'conflict'; current: CurrentClaimRow };

export function adminReportsRouter({
    db,
}: {
    db: Pick<Database, 'withSystem'>;
}): Router {
    const router = Router();

    router.get('/reports', async (req, res, next) => {
        const query = queueQuery.safeParse(req.query);
        if (!query.success) {
            res.status(400).json({
                error: 'VALIDATION_ERROR',
                issues: query.error.issues,
            });
            return;
        }

        const {
            status,
            target_type,
            reason,
            assigned_to,
            since,
            cursor,
            limit,
        } = query.data;
        const filters = [
            status ?? null,
            target_type ?? null,
            reason ?? null,
            assigned_to === 'me' ? req.user!.id : null,
            since ?? null,
        ];

        try {
            const { rows, counts } = await db.withSystem(async (tx) => {
                const page = await tx.query<QueueRow>(PAGE_SQL, [
                    ...filters,
                    cursor?.createdAt ?? null,
                    cursor?.reportId ?? null,
                    limit + 1,
                ]);
                const totals = await tx.query<{
                    total: number;
                    open_count: number;
                }>(COUNTS_SQL, filters);
                return { rows: page.rows, counts: totals.rows[0] };
            });

            const hasMore = rows.length > limit;
            const pageRows = rows.slice(0, limit);
            const last = pageRows.at(-1);

            res.json({
                reports: pageRows.map(toReport),
                next_cursor: hasMore && last ? encodeCursor(last) : null,
                total: counts?.total ?? 0,
                open_count: counts?.open_count ?? 0,
            });
        } catch (error) {
            next(error);
        }
    });

    router.post('/reports/:id/claim', async (req, res, next) => {
        const reportId = reportIdSchema.safeParse(req.params.id);
        if (!reportId.success) {
            res.status(400).json({ error: 'VALIDATION_ERROR' });
            return;
        }
        const moderatorId = req.user!.id;

        try {
            const result = await db.withSystem<ClaimResult>(async (tx) => {
                const { rows } = await tx.query<ClaimRow>(
                    `UPDATE public.reports
                     SET status = 'in_review', assigned_to = $2
                     WHERE report_id = $1 AND status = 'pending' AND assigned_to IS NULL
                     RETURNING report_id, target_type, target_id`,
                    [reportId.data, moderatorId]
                );
                const claimed = rows[0];
                if (claimed) {
                    await logModerationAction(tx, {
                        moderatorId,
                        action: 'claim',
                        targetType: claimed.target_type,
                        targetId: claimed.target_id,
                        reportId: claimed.report_id,
                    });
                    return { outcome: 'claimed' };
                }

                const current = await tx.query<CurrentClaimRow>(
                    `SELECT r.status, u.user_id AS assignee_id, u.username AS assignee_username
                     FROM public.reports r
                     LEFT JOIN public.users u ON u.user_id = r.assigned_to
                     WHERE r.report_id = $1`,
                    [reportId.data]
                );
                const row = current.rows[0];
                if (!row) return { outcome: 'not_found' };
                if (
                    row.status === 'in_review' &&
                    row.assignee_id === moderatorId
                ) {
                    return { outcome: 'already_mine' };
                }
                return { outcome: 'conflict', current: row };
            });

            if (result.outcome === 'not_found') {
                res.status(404).json({ error: 'NOT_FOUND' });
                return;
            }
            if (result.outcome === 'conflict') {
                const { assignee_id, assignee_username } = result.current;
                res.status(409).json({
                    error: 'ALREADY_CLAIMED',
                    status: result.current.status,
                    assigned_to: assignee_id
                        ? { id: assignee_id, username: assignee_username }
                        : null,
                });
                return;
            }
            res.json({
                report_id: reportId.data,
                status: 'in_review',
                assigned_to: { id: moderatorId },
            });
        } catch (error) {
            next(error);
        }
    });

    return router;
}
