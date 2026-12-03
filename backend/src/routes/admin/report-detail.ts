import { Router, type Request } from 'express';
import { z } from 'zod';
import type { Database } from '../../db/with-user.js';
import type { REPORT_TARGETS } from '../../helpers/resolve-target.js';
import type {
    EvidenceReader,
    EvidenceSnapshot,
} from '../../services/evidence-reader.js';
import { logModerationAction } from '../../services/moderation-log.js';

const reportIdSchema = z.uuid();

interface DetailRow {
    report_id: string;
    target_type: REPORT_TARGETS;
    target_id: string;
    reason: string;
    details: string | null;
    status: string;
    created_at: Date;
    resolved_at: Date | null;
    reporter_id: string | null;
    reporter_username: string | null;
    assignee_id: string | null;
    assignee_username: string | null;
    author_id: string | null;
    author_username: string | null;
    author_avatar: string | null;
    owner_id: string | null;
    owner_username: string | null;
    owner_avatar: string | null;
    posted_at: Date | null;
    live_text: string | null;
    content_state: 'visible' | 'hidden' | 'deleted';
}

interface RelatedRow {
    report_id: string;
    status: string;
    created_at: Date;
    reporter_username: string | null;
}

interface SanctionRow {
    action: string;
    notes: string | null;
    suspend_until: Date | null;
    created_at: Date;
}

const DETAIL_SQL = `
    SELECT r.report_id, r.target_type, r.target_id, r.reason, r.details, r.status,
           r.created_at, r.resolved_at,
           reporter.user_id AS reporter_id, reporter.username AS reporter_username,
           assignee.user_id AS assignee_id, assignee.username AS assignee_username,
           author.user_id AS author_id, author.username AS author_username,
           author.profile_pic AS author_avatar,
           owner.user_id AS owner_id, owner.username AS owner_username,
           owner.profile_pic AS owner_avatar,
           COALESCE(p.created_at, f.created_at, c.created_at, m.created_at,
                    CASE WHEN r.target_type = 'profile' THEN author.created_at END) AS posted_at,
           COALESCE(p.description, f.content, c.content, m.content) AS live_text,
           CASE
               WHEN r.target_type = 'profile'
                   THEN CASE WHEN author.user_id IS NULL THEN 'deleted' ELSE 'visible' END
               WHEN COALESCE(p.post_id, f.fragment_id, c.comment_id, m.message_id) IS NULL THEN 'deleted'
               WHEN COALESCE(p.hidden_at, f.hidden_at, c.hidden_at, m.hidden_at) IS NOT NULL THEN 'hidden'
               ELSE 'visible'
           END AS content_state
    FROM public.reports r
    LEFT JOIN public.posts p ON r.target_type = 'post' AND p.post_id = r.target_id
    LEFT JOIN public.fragments f ON r.target_type = 'fragment' AND f.fragment_id = r.target_id
    LEFT JOIN public.comments c ON r.target_type = 'comment' AND c.comment_id = r.target_id
    LEFT JOIN public.messages m ON r.target_type = 'message' AND m.message_id = r.target_id
    LEFT JOIN public.users author ON author.user_id = COALESCE(
        p.author_id, f.author_id, c.user_id, m.sender_id,
        CASE WHEN r.target_type = 'profile' THEN r.target_id END, r.target_author_id)
    LEFT JOIN public.users owner ON owner.user_id = COALESCE(p.account_owner_id, f.account_owner_id)
    LEFT JOIN public.users reporter ON reporter.user_id = r.reporter_id
    LEFT JOIN public.users assignee ON assignee.user_id = r.assigned_to
    WHERE r.report_id = $1`;

const RELATED_SQL = `
    SELECT r.report_id, r.status, r.created_at, u.username AS reporter_username
    FROM public.reports r
    LEFT JOIN public.users u ON u.user_id = r.reporter_id
    WHERE r.target_type = $1 AND r.target_id = $2 AND r.report_id <> $3
    ORDER BY r.created_at DESC
    LIMIT 20`;

const SANCTIONS_SQL = `
    SELECT action, notes, suspend_until, created_at
    FROM public.moderation_actions
    WHERE target_type = 'profile' AND target_id = $1 AND action IN ('warn', 'suspend', 'ban')
    ORDER BY created_at DESC
    LIMIT 20`;

const TEXT_FIELD: Record<REPORT_TARGETS, string | null> = {
    post: 'description',
    fragment: 'content',
    comment: 'content',
    message: 'content',
    profile: null,
};

function snapshotText(
    type: REPORT_TARGETS,
    snapshot: EvidenceSnapshot | undefined
) {
    const field = TEXT_FIELD[type];
    const value = field ? snapshot?.content[field] : undefined;
    return typeof value === 'string' ? value : null;
}

const person = (
    id: string | null,
    username: string | null,
    avatar: string | null
) => (id ? { id, username, avatar_url: avatar } : null);

const iso = (date: Date | null) => date?.toISOString() ?? null;

export function reportDetailRouter({
    db,
    evidence,
}: {
    db: Pick<Database, 'withSystem'>;
    evidence?: EvidenceReader;
}): Router {
    const router = Router();

    async function readEvidence(req: Request, reportId: string) {
        if (!evidence) return null;
        try {
            return await evidence.read(reportId);
        } catch (error) {
            req.log.error({ err: error, reportId }, 'evidence read failed');
            return null;
        }
    }

    router.get('/reports/:id', async (req, res, next) => {
        const reportId = reportIdSchema.safeParse(req.params.id);
        if (!reportId.success) {
            res.status(400).json({ error: 'VALIDATION_ERROR' });
            return;
        }
        const moderatorId = req.user!.id;

        try {
            const found = await db.withSystem(async (tx) => {
                const { rows } = await tx.query<DetailRow>(DETAIL_SQL, [
                    reportId.data,
                ]);
                const report = rows[0];
                if (!report) return null;

                const related = await tx.query<RelatedRow>(RELATED_SQL, [
                    report.target_type,
                    report.target_id,
                    report.report_id,
                ]);
                const sanctions = report.author_id
                    ? await tx.query<SanctionRow>(SANCTIONS_SQL, [
                          report.author_id,
                      ])
                    : { rows: [] };

                await logModerationAction(tx, {
                    moderatorId,
                    action: 'view_evidence',
                    targetType: report.target_type,
                    targetId: report.target_id,
                    reportId: report.report_id,
                });

                return {
                    report,
                    related: related.rows,
                    sanctions: sanctions.rows,
                };
            });

            if (!found) {
                res.status(404).json({ error: 'NOT_FOUND' });
                return;
            }

            const { report, related, sanctions } = found;
            const links = await readEvidence(req, report.report_id);
            const showsOwner =
                report.target_type === 'post' ||
                report.target_type === 'fragment';

            res.json({
                report_id: report.report_id,
                target_type: report.target_type,
                target_id: report.target_id,
                reason: report.reason,
                details: report.details,
                status: report.status,
                created_at: report.created_at.toISOString(),
                resolved_at: iso(report.resolved_at),
                reporter: report.reporter_id
                    ? {
                          id: report.reporter_id,
                          username: report.reporter_username,
                      }
                    : null,
                assigned_to: report.assignee_id
                    ? {
                          id: report.assignee_id,
                          username: report.assignee_username,
                      }
                    : null,
                author: person(
                    report.author_id,
                    report.author_username,
                    report.author_avatar
                ),
                account_owner: showsOwner
                    ? person(
                          report.owner_id,
                          report.owner_username,
                          report.owner_avatar
                      )
                    : null,
                content: {
                    state: report.content_state,
                    posted_at: iso(report.posted_at),
                    text:
                        snapshotText(report.target_type, links?.snapshot) ??
                        report.live_text,
                },
                evidence: links
                    ? {
                          captured_at: links.snapshot.capturedAt,
                          media_url: links.mediaUrl,
                          media_type:
                              links.snapshot.content.media_type === 'video'
                                  ? 'video'
                                  : 'image',
                          expires_at: links.expiresAt,
                      }
                    : null,
                related_reports: related.map((row) => ({
                    report_id: row.report_id,
                    status: row.status,
                    created_at: row.created_at.toISOString(),
                    reporter: row.reporter_username
                        ? { username: row.reporter_username }
                        : null,
                })),
                author_sanctions: sanctions.map((row) => ({
                    action: row.action,
                    notes: row.notes,
                    suspend_until: iso(row.suspend_until),
                    created_at: row.created_at.toISOString(),
                })),
            });
        } catch (error) {
            next(error);
        }
    });

    return router;
}
