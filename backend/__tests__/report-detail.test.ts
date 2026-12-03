import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { createDatabase, type Database } from '../src/db/with-user.js';
import type { EvidenceReader } from '../src/services/evidence-reader.js';

const MOD = '3a3a3a3a-0000-4000-8000-00000000003a';
const REPORTER = '3b3b3b3b-0000-4000-8000-00000000003b';
const CARLOS = '3c3c3c3c-0000-4000-8000-00000000003c';
const ANA = '3d3d3d3d-0000-4000-8000-00000000003d';
const USERS = [MOD, REPORTER, CARLOS, ANA];

function buildApp(db: Database, evidence?: EvidenceReader) {
    return createApp({
        nodeEnv: 'test',
        db,
        evidence,
        verifyToken: async (token) => ({ id: token.split('.')[0] ?? '' }),
        getStaffRole: async (userId) => (userId === MOD ? 'moderator' : null),
        getAccountStatus: async () => ({
            status: 'active',
            suspendedUntil: null,
        }),
    });
}

const asMod = { Authorization: `Bearer ${MOD}.e30.firma` };

describe('GET /admin/reports/:id sin base', () => {
    const app = buildApp({
        withUser: async () => {
            throw new Error('no se usa');
        },
        withSystem: async () => {
            throw new Error('no se usa');
        },
    });

    it('id que no es UUID → 400', async () => {
        expect(
            (await request(app).get('/admin/reports/no-es-uuid').set(asMod))
                .status
        ).toBe(400);
    });
});

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('GET /admin/reports/:id (Postgres)', () => {
    const pool = new pg.Pool({ connectionString: url, max: 2 });
    const db = createDatabase(pool);
    const evidence: EvidenceReader = {
        read: vi.fn(async () => ({
            snapshot: {
                capturedAt: '2026-12-02T12:00:00.000Z',
                content: {
                    description: 'texto capturado',
                    email: 'nunca@test.local',
                },
                mediaBlob: 'reports/x/media.jpg',
            },
            mediaUrl: 'https://blob.test/media.jpg?sp=r&sig=abc',
            expiresAt: '2026-12-02T12:15:00.000Z',
        })),
        sasUrl: vi.fn(),
        mediaUrl: vi.fn(async () => null),
    };
    const app = buildApp(db, evidence);
    const posts: Record<string, string> = {};
    const reports: Record<string, string> = {};

    async function post(key: string, author: string, owner: string) {
        const { rows } = await pool.query<{ post_id: string }>(
            `INSERT INTO public.posts (author_id, account_owner_id, media, description)
             VALUES ($1, $2, 'x.jpg', 'texto en vivo') RETURNING post_id`,
            [author, owner]
        );
        posts[key] = rows[0]!.post_id;
    }

    async function report(key: string, type: string, target: string) {
        const { rows } = await pool.query<{ report_id: string }>(
            `INSERT INTO public.reports (reporter_id, target_type, target_id, reason, details)
             VALUES ($1, $2, $3, 'bullying', '<script>alert(1)</script>')
             ON CONFLICT (reporter_id, target_type, target_id) DO UPDATE SET reason = EXCLUDED.reason
             RETURNING report_id`,
            [REPORTER, type, target]
        );
        reports[key] = rows[0]!.report_id;
    }

    beforeAll(async () => {
        await pool.query(
            `INSERT INTO public.users (user_id, full_name, username, email) VALUES
             ($1, 'Mod', 'det_mod', 'det_mod@test.local'),
             ($2, 'R', 'det_reporter', 'det_r@test.local'),
             ($3, 'Carlos', 'carlos_dev', 'carlos@test.local'),
             ($4, 'Ana', 'ana.rmz', 'ana@test.local')
             ON CONFLICT (user_id) DO NOTHING`,
            USERS
        );
        await post('ajeno', CARLOS, ANA);
        await post('propio', CARLOS, CARLOS);
        await report('ajeno', 'post', posts.ajeno!);
        await report('propio', 'post', posts.propio!);
        await report('perfil', 'profile', CARLOS);
        await pool.query(
            `INSERT INTO public.reports (reporter_id, target_type, target_id, reason)
             VALUES ($1, 'post', $2, 'spam')`,
            [ANA, posts.ajeno]
        );
        await pool.query(
            `INSERT INTO public.moderation_actions (moderator_id, action, target_type, target_id, notes)
             VALUES ($1, 'warn', 'profile', $2, 'Aviso previo')`,
            [MOD, CARLOS]
        );
    });

    afterAll(async () => {
        await pool.end();
    });

    const get = (id: string) =>
        request(app).get(`/admin/reports/${id}`).set(asMod);

    it('post publicado por @carlos_dev en el perfil de @ana.rmz → ambos', async () => {
        const res = await get(reports.ajeno!);
        expect(res.status).toBe(200);
        expect(res.body.author).toEqual({
            id: CARLOS,
            username: 'carlos_dev',
            avatar_url: null,
        });
        expect(res.body.account_owner).toEqual({
            id: ANA,
            username: 'ana.rmz',
            avatar_url: null,
        });
    });

    it('post en su propio perfil → autor y dueño son la misma persona', async () => {
        const res = await get(reports.propio!);
        expect(res.body.account_owner.id).toBe(res.body.author.id);
    });

    it('trae evidencia, contenido, reportes relacionados y sanciones previas', async () => {
        const res = await get(reports.ajeno!);
        expect(res.body.content).toMatchObject({
            state: 'visible',
            text: 'texto capturado',
        });
        expect(res.body.evidence).toEqual({
            captured_at: '2026-12-02T12:00:00.000Z',
            media_url: 'https://blob.test/media.jpg?sp=r&sig=abc',
            media_type: 'image',
            expires_at: '2026-12-02T12:15:00.000Z',
        });
        expect(res.body.related_reports).toHaveLength(1);
        expect(res.body.related_reports[0].reporter).toEqual({
            username: 'ana.rmz',
        });
        expect(res.body.author_sanctions[0]).toMatchObject({
            action: 'warn',
            notes: 'Aviso previo',
        });
        expect(res.body.details).toBe('<script>alert(1)</script>');
    });

    it('nunca devuelve correos ni el snapshot crudo', async () => {
        const body = JSON.stringify((await get(reports.perfil!)).body);
        expect(body).not.toMatch(/@test\.local|email/);
    });

    it('un perfil reportado no tiene dueño de perfil aparte', async () => {
        const res = await get(reports.perfil!);
        expect(res.body.author.username).toBe('carlos_dev');
        expect(res.body.account_owner).toBeNull();
        expect(res.body.content.text).toBeNull();
    });

    it('cada consulta queda en la bitácora como view_evidence', async () => {
        const count = () =>
            pool
                .query<{ n: number }>(
                    "SELECT count(*)::int AS n FROM public.moderation_actions WHERE report_id = $1 AND action = 'view_evidence' AND moderator_id = $2",
                    [reports.propio, MOD]
                )
                .then(({ rows }) => rows[0]!.n);
        const before = await count();
        await get(reports.propio!);
        await get(reports.propio!);
        expect(await count()).toBe(before + 2);
    });

    it('contenido oculto o borrado se marca así', async () => {
        await pool.query(
            'UPDATE public.posts SET hidden_at = now() WHERE post_id = $1',
            [posts.propio]
        );
        expect((await get(reports.propio!)).body.content.state).toBe('hidden');

        const { rows } = await pool.query<{ report_id: string }>(
            `INSERT INTO public.reports (reporter_id, target_type, target_id, reason)
             VALUES ($1, 'comment', gen_random_uuid(), 'spam') RETURNING report_id`,
            [REPORTER]
        );
        const deleted = await get(rows[0]!.report_id);
        expect(deleted.body.content.state).toBe('deleted');
        expect(deleted.body.author).toBeNull();
    });

    it('si Blob falla, el detalle llega sin evidencia', async () => {
        vi.mocked(evidence.read).mockRejectedValueOnce(new Error('blob caído'));
        const res = await get(reports.ajeno!);
        expect(res.status).toBe(200);
        expect(res.body.evidence).toBeNull();
        expect(res.body.content.text).toBe('texto en vivo');
    });

    it('id inexistente → 404 sin registrar nada', async () => {
        const missing = '99999999-0000-4000-8000-000000000099';
        expect((await get(missing)).status).toBe(404);
        const { rows } = await pool.query(
            'SELECT 1 FROM public.moderation_actions WHERE report_id = $1',
            [missing]
        );
        expect(rows).toHaveLength(0);
    });
});
