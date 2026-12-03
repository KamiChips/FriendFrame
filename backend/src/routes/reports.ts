import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { Database } from '../db/with-user.js';
import {
    HttpError,
    resolveTarget,
    type REPORT_TARGETS,
} from '../helpers/resolve-target.js';
import { reportRateLimit } from '../middleware/report-limit.js';
import { Report } from '../schemas/report-schema.js';
import type { EvidenceTarget } from '../services/evidence.js';
import type { ImportReportTarget } from '../services/supabase-import.js';

export interface ReportsRouterDeps {
    authenticate: RequestHandler;
    checkAccountStatus: RequestHandler;
    db: Database;
    saveEvidence: (
        reporterId: string,
        reportId: string,
        target: EvidenceTarget
    ) => Promise<string>;
    importTarget?: ImportReportTarget;
}

const myReportsQuery = z.strictObject({
    limit: z.coerce.number().int().min(1).max(100).default(50),
    before: z.iso.datetime({ offset: true }).optional(),
});

interface MyReportRow {
    report_id: string;
    target_type: string;
    reason: string;
    status: string;
    created_at: Date;
}

const isUniqueViolation = (e: unknown) =>
    (e as { code?: string })?.code === '23505';

const bearerToken = (header: string | undefined) =>
    header?.replace(/^Bearer\s+/i, '').trim() ?? '';

export function reportsRouter({
    authenticate,
    checkAccountStatus,
    db,
    saveEvidence,
    importTarget,
}: ReportsRouterDeps): Router {
    const router = Router();

    router.post(
        '/reports',
        authenticate,
        checkAccountStatus,
        reportRateLimit(),
        async (req, res, next) => {
            const parsed = Report.safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({
                    error: 'VALIDATION_ERROR',
                    issues: parsed.error.issues,
                });
                return;
            }

            const reporterId = req.user!.id;
            const { target_id, target_type, reason, details } = parsed.data;
            const contentType = target_type as REPORT_TARGETS;

            if (importTarget) {
                try {
                    await importTarget({
                        token: bearerToken(req.headers.authorization),
                        reporterId,
                        contentType,
                        targetId: target_id,
                    });
                } catch (error) {
                    req.log.error(
                        { err: error, targetType: target_type },
                        'content import from supabase failed'
                    );
                    res.status(503).json({
                        error: 'CONTENT_SOURCE_UNAVAILABLE',
                    });
                    return;
                }
            }

            let created: { report_id: string; status: string };
            try {
                created = await db.withUser(reporterId, async (tx) => {
                    await resolveTarget({
                        tx,
                        userId: reporterId,
                        targetId: target_id,
                        contentType,
                    });
                    try {
                        const { rows } = await tx.query<{
                            report_id: string;
                            status: string;
                        }>(
                            `INSERT INTO public.reports (reporter_id, target_id, target_type, reason, details)
                         VALUES ($1, $2, $3, $4, $5)
                         RETURNING report_id, status`,
                            [
                                reporterId,
                                target_id,
                                target_type,
                                reason,
                                details ?? null,
                            ]
                        );
                        const row = rows[0];
                        if (!row) throw new Error('REPORT_INSERT_FAILED');
                        return row;
                    } catch (error) {
                        if (isUniqueViolation(error))
                            throw new HttpError(409, 'ALREADY_REPORTED');
                        throw error;
                    }
                });
            } catch (error) {
                if (error instanceof HttpError) {
                    res.status(error.status).json({ error: error.code });
                    return;
                }
                next(error);
                return;
            }

            let evidencePath: string;
            try {
                evidencePath = await saveEvidence(
                    reporterId,
                    created.report_id,
                    { contentType, targetId: target_id }
                );
            } catch (error) {
                req.log.error(
                    { err: error, reportId: created.report_id },
                    'evidence upload failed'
                );
                await db
                    .withSystem((tx) =>
                        tx.query(
                            'DELETE FROM public.reports WHERE report_id = $1',
                            [created.report_id]
                        )
                    )
                    .catch((cleanupError: unknown) =>
                        req.log.error(
                            { err: cleanupError, reportId: created.report_id },
                            'report cleanup failed'
                        )
                    );
                res.status(503).json({ error: 'EVIDENCE_STORAGE_UNAVAILABLE' });
                return;
            }

            try {
                await db.withSystem((tx) =>
                    tx.query(
                        'UPDATE public.reports SET evidence_path = $1 WHERE report_id = $2',
                        [evidencePath, created.report_id]
                    )
                );
            } catch (error) {
                next(error);
                return;
            }

            res.status(201).json({
                report_id: created.report_id,
                status: created.status,
            });
        }
    );

    router.get(
        '/reports/me',
        authenticate,
        checkAccountStatus,
        async (req, res, next) => {
            const query = myReportsQuery.safeParse(req.query);
            if (!query.success) {
                res.status(400).json({
                    error: 'VALIDATION_ERROR',
                    issues: query.error.issues,
                });
                return;
            }

            try {
                const reports = await db.withUser(req.user!.id, async (tx) => {
                    const { rows } = await tx.query<MyReportRow>(
                        `SELECT report_id, target_type, reason, status, created_at
                         FROM public.reports
                         WHERE $2::timestamptz IS NULL OR created_at < $2::timestamptz
                         ORDER BY created_at DESC, report_id DESC
                         LIMIT $1`,
                        [query.data.limit, query.data.before ?? null]
                    );
                    return rows;
                });
                res.json(
                    reports.map((report) => ({
                        ...report,
                        created_at: report.created_at.toISOString(),
                    }))
                );
            } catch (error) {
                next(error);
            }
        }
    );

    return router;
}
