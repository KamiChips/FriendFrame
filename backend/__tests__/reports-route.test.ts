import pg from 'pg';
import request from 'supertest';
import {
    afterAll,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest';
import { createApp } from '../src/app.js';
import type { AccountStatus } from '../src/db/account-status.js';
import { createDatabase, type Database } from '../src/db/with-user.js';
import { reportsRouter } from '../src/routes/reports.js';

const REPORTER = 'a1a1a1a1-0000-4000-8000-0000000000a1';
const AUTHOR = 'b2b2b2b2-0000-4000-8000-0000000000b2';
const BLOCKER = 'c3c3c3c3-0000-4000-8000-0000000000c3';
const POST = 'd4d4d4d4-0000-4000-8000-0000000000d4';
const BLOCKED_POST = 'e5e5e5e5-0000-4000-8000-0000000000e5';
const CHAT = 'f6f6f6f6-0000-4000-8000-0000000000f6';
const MESSAGE = '07070707-0000-4000-8000-000000000007';

const statuses: Record<string, AccountStatus> = {
    [BLOCKER]: {
        status: 'suspended',
        suspendedUntil: new Date(Date.now() + 86_400_000),
    },
};

function buildApp(db: Database, saveEvidence = vi.fn(async () => 'reports/x')) {
    const app = createApp(
        {
            nodeEnv: 'test',
            verifyToken: async (token) => ({ id: token.split('.')[0] ?? '' }),
            getAccountStatus: async (userId) =>
                statuses[userId] ?? { status: 'active', suspendedUntil: null },
        },
        (app, deps) => {
            app.use(reportsRouter({ ...deps, db, saveEvidence }));
        }
    );
    return { app, saveEvidence };
}

const as = (userId: string) => ({
    Authorization: `Bearer ${userId}.e30.firma`,
});
const body = (target_id = POST, target_type = 'post') => ({
    target_id,
    target_type,
    reason: 'spam',
});

describe('POST /reports sin base de datos', () => {
    const db = {
        withUser: vi.fn(),
        withSystem: vi.fn(),
    } as unknown as Database;
    const { app } = buildApp(db);

    it('sin token → 401', async () => {
        const res = await request(app).post('/reports').send(body());
        expect(res.status).toBe(401);
        expect(db.withUser).not.toHaveBeenCalled();
    });

    it('usuario suspendido → 403 ACCOUNT_SUSPENDED', async () => {
        const res = await request(app)
            .post('/reports')
            .set(as(BLOCKER))
            .send(body());
        expect(res.status).toBe(403);
        expect(res.body.error).toBe('ACCOUNT_SUSPENDED');
    });

    it('cuerpo inválido → 400 VALIDATION_ERROR sin tocar la base', async () => {
        const res = await request(app)
            .post('/reports')
            .set(as(REPORTER))
            .send({ ...body('1; DROP TABLE users'), extra: 'x' });
        expect(res.status).toBe(400);
        expect(res.body.error).toBe('VALIDATION_ERROR');
        expect(db.withUser).not.toHaveBeenCalled();
    });
});

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('POST /reports (Postgres)', () => {
    const pool = new pg.Pool({ connectionString: url, max: 2 });
    const db = createDatabase(pool);
    const users = [REPORTER, AUTHOR, BLOCKER];

    async function cleanup() {
        await pool.query(
            'DELETE FROM public.reports WHERE reporter_id = ANY($1)',
            [users]
        );
        await pool.query('DELETE FROM public.messages WHERE chat_id = $1', [
            CHAT,
        ]);
        await pool.query('DELETE FROM public.chat_members WHERE chat_id = $1', [
            CHAT,
        ]);
        await pool.query('DELETE FROM public.chat WHERE chat_id = $1', [CHAT]);
        await pool.query(
            'DELETE FROM public.blocks WHERE blocker_id = ANY($1)',
            [users]
        );
        await pool.query('DELETE FROM public.posts WHERE post_id IN ($1, $2)', [
            POST,
            BLOCKED_POST,
        ]);
        await pool.query('DELETE FROM public.users WHERE user_id = ANY($1)', [
            users,
        ]);
    }

    beforeAll(async () => {
        await cleanup();
        await pool.query(
            `INSERT INTO public.users (user_id, full_name, username, email) VALUES
             ($1, 'R', 'rep_reporter', 'rep_reporter@test.local'),
             ($2, 'A', 'rep_author', 'rep_author@test.local'),
             ($3, 'B', 'rep_blocker', 'rep_blocker@test.local')`,
            users
        );
        await pool.query(
            `INSERT INTO public.posts (post_id, author_id, account_owner_id, media) VALUES
             ($1, $3, $4, 'a.jpg'), ($2, $4, $3, 'b.jpg')`,
            [POST, BLOCKED_POST, AUTHOR, BLOCKER]
        );
        await pool.query(
            'INSERT INTO public.blocks (blocker_id, blocked_id) VALUES ($1, $2)',
            [BLOCKER, REPORTER]
        );
        await pool.query(
            'INSERT INTO public.chat (chat_id, created_by) VALUES ($1, $2)',
            [CHAT, AUTHOR]
        );
        await pool.query(
            'INSERT INTO public.chat_members (chat_id, user_id) VALUES ($1, $2), ($1, $3)',
            [CHAT, AUTHOR, BLOCKER]
        );
        await pool.query(
            "INSERT INTO public.messages (message_id, chat_id, sender_id, content) VALUES ($1, $2, $3, 'hola')",
            [MESSAGE, CHAT, AUTHOR]
        );
    });

    beforeEach(async () => {
        await pool.query(
            'DELETE FROM public.reports WHERE reporter_id = ANY($1)',
            [users]
        );
    });

    afterAll(async () => {
        await cleanup();
        await pool.end();
    });

    const reportsOf = (userId: string) =>
        pool
            .query<{ status: string; evidence_path: string | null }>(
                'SELECT status, evidence_path FROM public.reports WHERE reporter_id = $1',
                [userId]
            )
            .then(({ rows }) => rows);

    it('reporte válido → 201, fila con evidencia y sin datos del autor', async () => {
        const { app, saveEvidence } = buildApp(db);
        const res = await request(app)
            .post('/reports')
            .set(as(REPORTER))
            .send(body());

        expect(res.status).toBe(201);
        expect(Object.keys(res.body).sort()).toEqual(['report_id', 'status']);
        expect(res.body.status).toBe('pending');
        expect(saveEvidence).toHaveBeenCalledWith(
            REPORTER,
            res.body.report_id,
            {
                contentType: 'post',
                targetId: POST,
            }
        );
        expect(await reportsOf(REPORTER)).toEqual([
            { status: 'pending', evidence_path: 'reports/x' },
        ]);
    });

    it('mismo reporte otra vez → 409 ALREADY_REPORTED', async () => {
        const { app } = buildApp(db);
        await request(app).post('/reports').set(as(REPORTER)).send(body());
        const res = await request(app)
            .post('/reports')
            .set(as(REPORTER))
            .send(body());
        expect(res.status).toBe(409);
        expect(res.body).toEqual({ error: 'ALREADY_REPORTED' });
    });

    it('Blob caído → 503 y no queda fila', async () => {
        const failing = vi.fn(async () => {
            throw new Error('blob no responde');
        });
        const { app } = buildApp(db, failing);
        const res = await request(app)
            .post('/reports')
            .set(as(REPORTER))
            .send(body());
        expect(res.status).toBe(503);
        expect(res.body).toEqual({ error: 'EVIDENCE_STORAGE_UNAVAILABLE' });
        expect(await reportsOf(REPORTER)).toEqual([]);
    });

    it('post de alguien que lo bloqueó → 404', async () => {
        const { app } = buildApp(db);
        const res = await request(app)
            .post('/reports')
            .set(as(REPORTER))
            .send(body(BLOCKED_POST));
        expect(res.status).toBe(404);
        expect(await reportsOf(REPORTER)).toEqual([]);
    });

    it('mensaje de un chat donde no es miembro → 404', async () => {
        const { app } = buildApp(db);
        const res = await request(app)
            .post('/reports')
            .set(as(REPORTER))
            .send(body(MESSAGE, 'message'));
        expect(res.status).toBe(404);
    });

    it('su propio post → 400 CANNOT_REPORT_SELF', async () => {
        const { app } = buildApp(db);
        const res = await request(app)
            .post('/reports')
            .set(as(AUTHOR))
            .send(body());
        expect(res.status).toBe(400);
        expect(res.body).toEqual({ error: 'CANNOT_REPORT_SELF' });
    });

    it('id inexistente → 404', async () => {
        const { app } = buildApp(db);
        const res = await request(app)
            .post('/reports')
            .set(as(REPORTER))
            .send(body('99999999-0000-4000-8000-000000000099'));
        expect(res.status).toBe(404);
    });

    async function seedReports(userId: string, count: number) {
        for (let i = 0; i < count; i++) {
            await pool.query(
                `INSERT INTO public.reports (reporter_id, target_type, target_id, reason, created_at)
                 VALUES ($1, 'post', gen_random_uuid(), 'spam', now() - make_interval(mins => $2))`,
                [userId, i]
            );
        }
    }

    it('GET /reports/me: A ve sus 3 reportes y B sus 2', async () => {
        await seedReports(REPORTER, 3);
        await seedReports(AUTHOR, 2);
        const { app } = buildApp(db);

        const a = await request(app).get('/reports/me').set(as(REPORTER));
        const b = await request(app).get('/reports/me').set(as(AUTHOR));

        expect(a.status).toBe(200);
        expect(a.body).toHaveLength(3);
        expect(b.body).toHaveLength(2);
    });

    it('GET /reports/me no expone moderador, notas ni evidencia', async () => {
        await seedReports(REPORTER, 1);
        const { app } = buildApp(db);
        const res = await request(app).get('/reports/me').set(as(REPORTER));

        expect(Object.keys(res.body[0]).sort()).toEqual([
            'created_at',
            'reason',
            'report_id',
            'status',
            'target_type',
        ]);
    });

    it('GET /reports/me pagina con limit y before', async () => {
        await seedReports(REPORTER, 3);
        const { app } = buildApp(db);

        const first = await request(app)
            .get('/reports/me?limit=2')
            .set(as(REPORTER));
        expect(first.body).toHaveLength(2);

        const before = encodeURIComponent(first.body[1].created_at);
        const rest = await request(app)
            .get(`/reports/me?limit=2&before=${before}`)
            .set(as(REPORTER));
        expect(rest.body).toHaveLength(1);
        expect(rest.body[0].report_id).not.toBe(first.body[0].report_id);
    });

    it('GET /reports/me rechaza parámetros inválidos y pide sesión', async () => {
        const { app } = buildApp(db);
        expect(
            (await request(app).get('/reports/me?limit=1000').set(as(REPORTER)))
                .status
        ).toBe(400);
        expect(
            (await request(app).get('/reports/me?user=otro').set(as(REPORTER)))
                .status
        ).toBe(400);
        expect((await request(app).get('/reports/me')).status).toBe(401);
    });
});
