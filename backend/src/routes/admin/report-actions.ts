import { Router } from 'express';
import { z } from 'zod';
import type { StaffRole } from '../../db/staff-roles.js';
import type { Database, Queryable } from '../../db/with-user.js';
import { HttpError, REPORT_TARGETS } from '../../helpers/resolve-target.js';
import { logModerationAction } from '../../services/moderation-log.js';
import {
    notifyAuthor,
    notifyReporters,
} from '../../services/moderation-notifications.js';
import {
    ModerationSyncError,
    skipModerationSync,
    type SyncedContent,
    type SyncModeration,
} from '../../services/moderation-sync.js';

const reportIdSchema = z.uuid();
const notes = z.string().trim().max(1000);

const actionSchema = z.discriminatedUnion('action', [
    z.strictObject({ action: z.literal('dismiss'), notes: notes.optional() }),
    z.strictObject({
        action: z.literal('hide_content'),
        notes: notes.optional(),
    }),
    z.strictObject({ action: z.literal('warn'), notes: notes.optional() }),
    z.strictObject({
        action: z.literal('suspend'),
        suspend_days: z.number().int().min(1).max(30),
        notes: notes.optional(),
    }),
    z.strictObject({ action: z.literal('ban'), notes: notes.min(10) }),
]);

type ActionBody = z.infer<typeof actionSchema>;

interface ReportRow {
    report_id: string;
    reporter_id: string | null;
    status: string;
    assigned_to: string | null;
    target_type: REPORT_TARGETS;
    target_id: string;
    author_id: string | null;
    author_role: StaffRole | null;
}

const LOCK_REPORT_SQL = `
    SELECT r.report_id, r.reporter_id, r.status, r.assigned_to, r.target_type, r.target_id,
           author.user_id AS author_id, roles.role AS author_role
    FROM public.reports r
    LEFT JOIN public.posts p ON r.target_type = 'post' AND p.post_id = r.target_id
    LEFT JOIN public.fragments f ON r.target_type = 'fragment' AND f.fragment_id = r.target_id
    LEFT JOIN public.comments c ON r.target_type = 'comment' AND c.comment_id = r.target_id
    LEFT JOIN public.messages m ON r.target_type = 'message' AND m.message_id = r.target_id
    LEFT JOIN public.users author ON author.user_id = COALESCE(
        p.author_id, f.author_id, c.user_id, m.sender_id,
        CASE WHEN r.target_type = 'profile' THEN r.target_id END, r.target_author_id)
    LEFT JOIN public.user_roles roles ON roles.user_id = author.user_id
    WHERE r.report_id = $1
    FOR UPDATE OF r`;

const CONTENT_TABLES: Partial<Record<REPORT_TARGETS, [string, string]>> = {
    [REPORT_TARGETS.post]: ['posts', 'post_id'],
    [REPORT_TARGETS.fragment]: ['fragments', 'fragment_id'],
    [REPORT_TARGETS.comment]: ['comments', 'comment_id'],
    [REPORT_TARGETS.message]: ['messages', 'message_id'],
};

const HIDE_SQL = Object.fromEntries(
    Object.entries(CONTENT_TABLES).map(([type, [table, key]]) => [
        type,
        `WITH hidden AS (
             UPDATE public.${table} SET hidden_at = now()
             WHERE ${key} = $1 AND hidden_at IS NULL
             RETURNING hidden_at)
         SELECT hidden_at FROM hidden
         UNION ALL
         SELECT hidden_at FROM public.${table} WHERE ${key} = $1 AND hidden_at IS NOT NULL`,
    ])
) as Partial<Record<REPORT_TARGETS, string>>;

const SANCTIONS = new Set(['warn', 'suspend', 'ban']);

function authorize(
    report: ReportRow,
    body: ActionBody,
    moderatorId: string,
    actorRole: StaffRole
) {
    if (report.status !== 'pending' && report.status !== 'in_review') {
        throw new HttpError(409, 'ALREADY_RESOLVED');
    }
    if (actorRole !== 'admin' && report.assigned_to !== moderatorId) {
        throw new HttpError(403, 'NOT_ASSIGNED');
    }
    if (body.action === 'hide_content' && !HIDE_SQL[report.target_type]) {
        throw new HttpError(400, 'INVALID_ACTION_FOR_TARGET');
    }
    if (SANCTIONS.has(body.action)) {
        if (!report.author_id) throw new HttpError(409, 'AUTHOR_NOT_FOUND');
        if (report.author_id === moderatorId) {
            throw new HttpError(403, 'CANNOT_SANCTION_SELF');
        }
        if (report.author_role === 'admin') {
            throw new HttpError(403, 'CANNOT_SANCTION_ADMIN');
        }
        if (report.author_role === 'moderator' && actorRole !== 'admin') {
            throw new HttpError(403, 'CANNOT_SANCTION_MODERATOR');
        }
    }
}

async function apply(
    tx: Queryable,
    report: ReportRow,
    body: ActionBody,
    sync: SyncModeration
) {
    switch (body.action) {
        case 'hide_content': {
            const { rows } = await tx.query<{ hidden_at: Date }>(
                HIDE_SQL[report.target_type]!,
                [report.target_id]
            );
            if (rows[0]) {
                await sync({
                    kind: 'content',
                    type: report.target_type as SyncedContent,
                    id: report.target_id,
                    hiddenAt: rows[0].hidden_at,
                });
            }
            return null;
        }
        case 'suspend': {
            const { rows } = await tx.query<{ suspended_until: Date }>(
                `UPDATE public.users
                 SET account_status = 'suspended',
                     suspended_until = now() + make_interval(days => $2)
                 WHERE user_id = $1 AND account_status <> 'banned'
                 RETURNING suspended_until`,
                [report.author_id, body.suspend_days]
            );
            if (!rows[0]) throw new HttpError(409, 'ALREADY_BANNED');
            await sync({
                kind: 'account',
                userId: report.author_id!,
                status: 'suspended',
                suspendedUntil: rows[0].suspended_until,
            });
            return rows[0].suspended_until;
        }
        case 'ban':
            await tx.query(
                `UPDATE public.users
                 SET account_status = 'banned', suspended_until = NULL
                 WHERE user_id = $1`,
                [report.author_id]
            );
            await sync({
                kind: 'account',
                userId: report.author_id!,
                status: 'banned',
                suspendedUntil: null,
            });
            return null;
        default:
            return null;
    }
}

export function reportActionsRouter({
    db,
    syncModeration = skipModerationSync,
}: {
    db: Pick<Database, 'withSystem'>;
    syncModeration?: SyncModeration;
}): Router {
    const router = Router();

    router.post('/reports/:id/actions', async (req, res, next) => {
        const reportId = reportIdSchema.safeParse(req.params.id);
        const body = actionSchema.safeParse(req.body);
        if (!reportId.success || !body.success) {
            res.status(400).json({
                error: 'VALIDATION_ERROR',
                issues: body.success ? [] : body.error.issues,
            });
            return;
        }

        const moderatorId = req.user!.id;
        const actorRole = req.staffRole ?? 'moderator';
        const action = body.data;
        const finalStatus =
            action.action === 'dismiss' ? 'dismissed' : 'resolved';

        try {
            const closedCount = await db.withSystem(async (tx) => {
                const { rows } = await tx.query<ReportRow>(LOCK_REPORT_SQL, [
                    reportId.data,
                ]);
                const report = rows[0];
                if (!report) throw new HttpError(404, 'NOT_FOUND');

                authorize(report, action, moderatorId, actorRole);
                const suspendUntil = await apply(
                    tx,
                    report,
                    action,
                    syncModeration
                );

                const sanction = SANCTIONS.has(action.action);
                await logModerationAction(tx, {
                    moderatorId,
                    action: action.action,
                    targetType: sanction
                        ? REPORT_TARGETS.profile
                        : report.target_type,
                    targetId: sanction ? report.author_id! : report.target_id,
                    reportId: report.report_id,
                    notes: action.notes,
                    suspendUntil: suspendUntil ?? undefined,
                });

                await tx.query(
                    `UPDATE public.reports
                     SET status = $2, resolved_at = now(), assigned_to = COALESCE(assigned_to, $3)
                     WHERE report_id = $1`,
                    [report.report_id, finalStatus, moderatorId]
                );
                const others = await tx.query<{ reporter_id: string | null }>(
                    `UPDATE public.reports
                     SET status = $3, resolved_at = now()
                     WHERE target_type = $1 AND target_id = $2 AND status = 'pending'
                     RETURNING reporter_id`,
                    [report.target_type, report.target_id, finalStatus]
                );

                if (action.action !== 'dismiss' && report.author_id) {
                    await notifyAuthor(tx, report.author_id, action.action, {
                        type: report.target_type,
                        id: report.target_id,
                    });
                }
                await notifyReporters(
                    tx,
                    [
                        report.reporter_id,
                        ...others.rows.map((row) => row.reporter_id),
                    ].filter((id): id is string => id !== null)
                );
                return 1 + others.rows.length;
            });

            res.json({
                report_id: reportId.data,
                status: finalStatus,
                closed_count: closedCount,
            });
        } catch (error) {
            if (error instanceof HttpError) {
                res.status(error.status).json({ error: error.code });
                return;
            }
            if (error instanceof ModerationSyncError) {
                req.log.error(
                    { err: error, reportId: reportId.data },
                    'moderation sync to supabase failed'
                );
                res.status(503).json({ error: 'MODERATION_SYNC_UNAVAILABLE' });
                return;
            }
            next(error);
        }
    });

    return router;
}
