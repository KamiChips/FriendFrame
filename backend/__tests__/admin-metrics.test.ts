import pg from 'pg';
import request from 'supertest';
import { createApp } from '../src/app.js';
import {
    createDatabase,
    type Database,
    type Queryable,
} from '../src/db/with-user.js';
import { afterAll, describe, expect, it } from 'vitest';

const cannedRow = {
    pending: 5,
    in_review: 2,
    resolved_per_week: Array.from({ length: 8 }, (_, i) => ({
        week_start: `2026-10-${String(5 + i * 3).padStart(2, '0')}`,
        count: i,
    })),
    reports_by_reason: [
        { reason: 'spam', count: 12 },
        { reason: 'bullying', count: 8 },
    ],
    suspended: 4,
    banned: 2,
    avg_resolution_time_hours: 18.5,
};

const fakeDb: Database = {
    withUser: async () => {
        throw new Error('no se usa');
    },
    withSystem: (fn) =>
        fn({
            query: async () => ({ rows: [cannedRow] }),
        } as unknown as Queryable),
};

const app = createApp({
    nodeEnv: 'test',
    db: fakeDb,
    verifyToken: async (token) => ({ id: token.split('.')[0] ?? '' }),
    getStaffRole: async (userId) => (userId === 'mod' ? 'moderator' : null),
    getAccountStatus: async () => ({ status: 'active', suspendedUntil: null }),
});
const tokenFor = (userId: string) => ({
    Authorization: `Bearer ${userId}.e30.firma`,
});
const staff = tokenFor('mod');

describe(' GET /admin/metrics', () => {
    it('responde 200 con la estructura esperada', async () => {
        const res = await request(app).get('/admin/metrics').set(staff);
        expect(res.status).toBe(200);

        expect(res.body.open_reports).toEqual(
            expect.objectContaining({
                pending: expect.any(Number),
                in_review: expect.any(Number),
                total: expect.any(Number),
            })
        );

        expect(res.body.resolved_per_week).toHaveLength(8);
        for (const w of res.body.resolved_per_week) {
            expect(w).toEqual({
                week_start: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
                count: expect.any(Number),
            });
        }

        expect(Array.isArray(res.body.reports_by_reason)).toBe(true);
        expect(res.body.users).toEqual({
            suspended: expect.any(Number),
            banned: expect.any(Number),
        });
        expect(typeof res.body.avg_resolution_time_hours).toBe('number');
    });

    it('open_reports.total es pending + in_review', async () => {
        const res = await request(app).get('/admin/metrics').set(staff);
        const { pending, in_review, total } = res.body.open_reports;
        expect(total).toBe(pending + in_review);
    });

    it('no exponde datos personales ni IDs', async () => {
        const res = await request(app).get('/admin/metrics').set(staff);
        expect(JSON.stringify(res.body)).not.toMatch(
            /user_id|email|reporter|"id"/
        );
    });

    it('sin token → 401', async () => {
        const res = await request(app).get('/admin/metrics');
        expect(res.status).toBe(401);
    });

    it('usuario sin rol → 403', async () => {
        const res = await request(app)
            .get('/admin/metrics')
            .set(tokenFor('normal'));
        expect(res.status).toBe(403);
    });
});

const url = process.env.TEST_DATABASE_URL;
const REPORTER = '9a9a9a9a-0000-4000-8000-00000000009a';

describe.skipIf(!url)('GET /admin/metrics (Postgres)', () => {
    const pool = new pg.Pool({ connectionString: url, max: 2 });
    const dbApp = createApp({
        nodeEnv: 'test',
        db: createDatabase(pool),
        verifyToken: async (token) => ({ id: token.split('.')[0] ?? '' }),
        getStaffRole: async (userId) => (userId === 'mod' ? 'moderator' : null),
        getAccountStatus: async () => ({
            status: 'active',
            suspendedUntil: null,
        }),
    });
    const metrics = () =>
        request(dbApp)
            .get('/admin/metrics')
            .set(staff)
            .then((res) => res.body);
    afterAll(async () => {
        await pool.end();
    });

    const thisWeek = (body: { resolved_per_week: { count: number }[] }) =>
        body.resolved_per_week.at(-1)!.count;

    it('con 5 pending y 3 resolved nuevos → la respuesta cambia exactamente en eso', async () => {
        await pool.query(
            `INSERT INTO public.users (user_id, full_name, username, email)
             VALUES ($1, 'Metric', 'metric_reporter', 'metric_reporter@test.local')
             ON CONFLICT (user_id) DO NOTHING`,
            [REPORTER]
        );
        const before = await metrics();

        for (let i = 0; i < 5; i++) {
            await pool.query(
                `INSERT INTO public.reports (reporter_id, target_type, target_id, reason)
                 VALUES ($1, 'profile', gen_random_uuid(), 'scam')`,
                [REPORTER]
            );
        }
        for (let i = 0; i < 3; i++) {
            await pool.query(
                `INSERT INTO public.reports (reporter_id, target_type, target_id, reason, status, created_at, resolved_at)
                 VALUES ($1, 'profile', gen_random_uuid(), 'scam', 'resolved', now() - interval '2 hours', now())`,
                [REPORTER]
            );
        }
        const after = await metrics();

        expect(after.open_reports.pending).toBe(
            before.open_reports.pending + 5
        );
        expect(after.open_reports.total).toBe(before.open_reports.total + 5);
        expect(thisWeek(after)).toBe(thisWeek(before) + 3);
        const scam = (body: {
            reports_by_reason: { reason: string; count: number }[];
        }) =>
            body.reports_by_reason.find((r) => r.reason === 'scam')?.count ?? 0;
        expect(scam(after)).toBe(scam(before) + 8);
    });

    it('coincide con consultas manuales a la base', async () => {
        const body = await metrics();
        const { rows } = await pool.query(`
            SELECT
                (SELECT count(*)::int FROM public.reports WHERE status = 'pending') AS pending,
                (SELECT count(*)::int FROM public.reports WHERE status = 'in_review') AS in_review,
                (SELECT count(*)::int FROM public.users WHERE account_status = 'banned') AS banned,
                (SELECT round((extract(epoch FROM avg(resolved_at - created_at)) / 3600)::numeric, 1)::float
                 FROM public.reports WHERE resolved_at IS NOT NULL) AS avg_hours`);

        expect(body.open_reports.pending).toBe(rows[0].pending);
        expect(body.open_reports.in_review).toBe(rows[0].in_review);
        expect(body.users.banned).toBe(rows[0].banned);
        expect(body.avg_resolution_time_hours).toBe(rows[0].avg_hours);
        expect(body.resolved_per_week).toHaveLength(8);
        const weeks = body.resolved_per_week.map((w: { week_start: string }) =>
            Date.parse(w.week_start)
        );
        expect([...weeks].sort((a, b) => a - b)).toEqual(weeks);
        expect(new Date(weeks.at(-1)).getUTCDay()).toBe(1);
    });
});
