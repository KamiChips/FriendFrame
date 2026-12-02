import { Router } from 'express';
import type { Database } from '../../db/with-user.js';

interface MetricsRow {
    pending: number;
    in_review: number;
    resolved_per_week: { week_start: string; count: number }[];
    reports_by_reason: { reason: string; count: number }[];
    suspended: number;
    banned: number;
    avg_resolution_time_hours: number | null;
}

const METRICS_SQL = `
    WITH weeks AS (
        SELECT generate_series(
            date_trunc('week', now() AT TIME ZONE 'UTC') - interval '7 weeks',
            date_trunc('week', now() AT TIME ZONE 'UTC'),
            interval '1 week'
        ) AS week_start
    ),
    closed AS (
        SELECT date_trunc('week', resolved_at AT TIME ZONE 'UTC') AS week_start
        FROM public.reports
        WHERE resolved_at IS NOT NULL
    )
    SELECT
        (SELECT count(*)::int FROM public.reports WHERE status = 'pending') AS pending,
        (SELECT count(*)::int FROM public.reports WHERE status = 'in_review') AS in_review,
        (SELECT json_agg(json_build_object(
                    'week_start', to_char(w.week_start, 'YYYY-MM-DD'),
                    'count', (SELECT count(*)::int FROM closed c WHERE c.week_start = w.week_start)
                ) ORDER BY w.week_start)
         FROM weeks w) AS resolved_per_week,
        (SELECT coalesce(json_agg(json_build_object('reason', reason, 'count', total)
                                  ORDER BY total DESC, reason), '[]'::json)
         FROM (SELECT reason::text AS reason, count(*)::int AS total
               FROM public.reports GROUP BY reason) by_reason) AS reports_by_reason,
        (SELECT count(*)::int FROM public.users
         WHERE account_status = 'suspended' AND (suspended_until IS NULL OR suspended_until > now())) AS suspended,
        (SELECT count(*)::int FROM public.users WHERE account_status = 'banned') AS banned,
        (SELECT round((extract(epoch FROM avg(resolved_at - created_at)) / 3600)::numeric, 1)::float
         FROM public.reports WHERE resolved_at IS NOT NULL) AS avg_resolution_time_hours`;

export function metricsRouter({
    db,
}: {
    db: Pick<Database, 'withSystem'>;
}): Router {
    const router = Router();

    router.get('/metrics', async (_req, res, next) => {
        try {
            const row = await db.withSystem(async (tx) => {
                const { rows } = await tx.query<MetricsRow>(METRICS_SQL);
                return rows[0];
            });

            const pending = row?.pending ?? 0;
            const inReview = row?.in_review ?? 0;
            res.json({
                generated_at: new Date().toISOString(),
                open_reports: {
                    pending,
                    in_review: inReview,
                    total: pending + inReview,
                },
                resolved_per_week: row?.resolved_per_week ?? [],
                reports_by_reason: row?.reports_by_reason ?? [],
                users: {
                    suspended: row?.suspended ?? 0,
                    banned: row?.banned ?? 0,
                },
                avg_resolution_time_hours:
                    row?.avg_resolution_time_hours ?? null,
            });
        } catch (error) {
            next(error);
        }
    });

    return router;
}
