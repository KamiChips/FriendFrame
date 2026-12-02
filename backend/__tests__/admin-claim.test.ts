import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createDatabase, type Database } from '../src/db/with-user.js';

const MOD_A = '2a2a2a2a-0000-4000-8000-00000000002a';
const MOD_B = '2b2b2b2b-0000-4000-8000-00000000002b';
const REPORTER = '2c2c2c2c-0000-4000-8000-00000000002c';
const TARGET = '2d2d2d2d-0000-4000-8000-00000000002d';
const USERS = [MOD_A, MOD_B, REPORTER, TARGET];

function buildApp(db: Database) {
    return createApp({
        nodeEnv: 'test',
        db,
        verifyToken: async (token) => ({ id: token.split('.')[0] ?? '' }),
        getStaffRole: async (userId) =>
            userId === MOD_A || userId === MOD_B ? 'moderator' : null,
        getAccountStatus: async () => ({
            status: 'active',
            suspendedUntil: null,
        }),
    });
}

const as = (userId: string) => ({
    Authorization: `Bearer ${userId}.e30.firma`,
});

describe('POST /admin/reports/:id/claim sin base', () => {
    const app = buildApp({
        withUser: async () => {
            throw new Error('no se usa');
        },
        withSystem: async () => {
            throw new Error('no se usa');
        },
    });

    it('id que no es UUID → 400', async () => {
        const res = await request(app)
            .post("/admin/reports/1' OR 1=1/claim")
            .set(as(MOD_A));
        expect(res.status).toBe(400);
    });

    it('usuario sin rol → 403', async () => {
        const res = await request(app)
            .post(`/admin/reports/${TARGET}/claim`)
            .set(as(REPORTER));
        expect(res.status).toBe(403);
    });
});

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('POST /admin/reports/:id/claim (Postgres)', () => {
    const pool = new pg.Pool({ connectionString: url, max: 4 });
    const app = buildApp(createDatabase(pool));
    let reportId: string;

    beforeAll(async () => {
        await pool.query(
            `INSERT INTO public.users (user_id, full_name, username, email) VALUES
             ($1, 'Mod A', 'claim_a', 'claim_a@test.local'),
             ($2, 'Mod B', 'claim_b', 'claim_b@test.local'),
             ($3, 'R', 'claim_r', 'claim_r@test.local'),
             ($4, 'T', 'claim_t', 'claim_t@test.local')
             ON CONFLICT (user_id) DO NOTHING`,
            USERS
        );
    });

    beforeEach(async () => {
        const { rows } = await pool.query<{ report_id: string }>(
            `INSERT INTO public.reports (reporter_id, target_type, target_id, reason)
             VALUES ($1, 'profile', gen_random_uuid(), 'spam') RETURNING report_id`,
            [REPORTER]
        );
        reportId = rows[0]!.report_id;
    });

    afterAll(async () => {
        await pool.end();
    });

    const claim = (userId: string, id = reportId) =>
        request(app).post(`/admin/reports/${id}/claim`).set(as(userId));

    const claimLogs = () =>
        pool
            .query<{ moderator_id: string }>(
                "SELECT moderator_id FROM public.moderation_actions WHERE report_id = $1 AND action = 'claim'",
                [reportId]
            )
            .then(({ rows }) => rows);

    it('tomar un reporte pendiente → 200, queda en revisión y en la bitácora', async () => {
        const res = await claim(MOD_A);
        expect(res.status).toBe(200);
        expect(res.body).toEqual({
            report_id: reportId,
            status: 'in_review',
            assigned_to: { id: MOD_A },
        });

        const { rows } = await pool.query(
            'SELECT status, assigned_to FROM public.reports WHERE report_id = $1',
            [reportId]
        );
        expect(rows[0]).toEqual({ status: 'in_review', assigned_to: MOD_A });
        expect(await claimLogs()).toEqual([{ moderator_id: MOD_A }]);
    });

    it('dos moderadores al mismo tiempo: uno 200 y otro 409', async () => {
        const [a, b] = await Promise.all([claim(MOD_A), claim(MOD_B)]);
        const statuses = [a.status, b.status].sort();
        expect(statuses).toEqual([200, 409]);

        const winner = a.status === 200 ? MOD_A : MOD_B;
        const loser = a.status === 409 ? a : b;
        expect(loser.body.error).toBe('ALREADY_CLAIMED');
        expect(loser.body.assigned_to.id).toBe(winner);
        expect(await claimLogs()).toHaveLength(1);
    });

    it('si ya lo tomó otro → 409 con quién lo tiene', async () => {
        await claim(MOD_A);
        const res = await claim(MOD_B);
        expect(res.status).toBe(409);
        expect(res.body).toEqual({
            error: 'ALREADY_CLAIMED',
            status: 'in_review',
            assigned_to: { id: MOD_A, username: 'claim_a' },
        });
    });

    it('volver a tomar el propio → 200 sin duplicar la bitácora', async () => {
        await claim(MOD_A);
        expect((await claim(MOD_A)).status).toBe(200);
        expect(await claimLogs()).toHaveLength(1);
    });

    it('reporte ya resuelto → 409', async () => {
        await pool.query(
            "UPDATE public.reports SET status = 'resolved', resolved_at = now() WHERE report_id = $1",
            [reportId]
        );
        const res = await claim(MOD_A);
        expect(res.status).toBe(409);
        expect(res.body.status).toBe('resolved');
        expect(await claimLogs()).toEqual([]);
    });

    it('reporte inexistente → 404', async () => {
        const res = await claim(MOD_A, '99999999-0000-4000-8000-000000000099');
        expect(res.status).toBe(404);
    });
});
