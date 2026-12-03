import { randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { createDatabase } from '../src/db/with-user.js';
import type { EvidenceReader } from '../src/services/evidence-reader.js';

const MOD = '8a8a8a8a-0000-4000-8000-00000000008a';
const NORMAL = '8b8b8b8b-0000-4000-8000-00000000008b';
const OWNER = '8c8c8c8c-0000-4000-8000-00000000008c';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('GET /admin/users/:id/hidden-content (Postgres)', () => {
    const pool = new pg.Pool({ connectionString: url, max: 2 });
    const evidence: EvidenceReader = {
        read: vi.fn(),
        sasUrl: vi.fn(),
        mediaUrl: vi.fn(async (name) =>
            name ? `https://blob.test/media/${name}?sp=r` : null
        ),
    };
    const app = createApp({
        nodeEnv: 'test',
        db: createDatabase(pool),
        evidence,
        verifyToken: async (token) => ({ id: token.split('.')[0] ?? '' }),
        getStaffRole: async (userId) => (userId === MOD ? 'moderator' : null),
        getAccountStatus: async () => ({
            status: 'active',
            suspendedUntil: null,
        }),
    });
    const as = (userId: string) => ({
        Authorization: `Bearer ${userId}.e30.firma`,
    });
    const author = randomUUID();
    const ids: Record<string, string> = {};

    beforeAll(async () => {
        await pool.query(
            `INSERT INTO public.users (user_id, full_name, username, email) VALUES
             ($1, 'Mod', 'hid_mod', 'hid_mod@test.local'),
             ($2, 'Normal', 'hid_normal', 'hid_normal@test.local'),
             ($3, 'Owner', 'hid_owner', 'hid_owner@test.local')
             ON CONFLICT (user_id) DO NOTHING`,
            [MOD, NORMAL, OWNER]
        );
        await pool.query(
            `INSERT INTO public.users (user_id, full_name, username, email)
             VALUES ($1, 'Autor', $2, $3)`,
            [author, `hid_${author.slice(0, 8)}`, `${author}@test.local`]
        );

        const post = async (
            key: string,
            hiddenAt: string | null,
            text: string
        ) => {
            const { rows } = await pool.query<{ post_id: string }>(
                `INSERT INTO public.posts (author_id, account_owner_id, media, description, hidden_at)
                 VALUES ($1, $2, $3, $4, $5) RETURNING post_id`,
                [author, OWNER, `${key}.jpg`, text, hiddenAt]
            );
            ids[key] = rows[0]!.post_id;
        };
        await post('old', '2026-11-01T10:00:00Z', 'x'.repeat(300));
        await post('new', '2026-11-05T10:00:00Z', 'oculto reciente');
        await post('visible', null, 'a la vista');

        const comment = await pool.query<{ comment_id: string }>(
            `INSERT INTO public.comments (user_id, post_id, content, hidden_at)
             VALUES ($1, $2, 'comentario oculto', '2026-11-03T10:00:00Z') RETURNING comment_id`,
            [author, ids.visible]
        );
        ids.comment = comment.rows[0]!.comment_id;

        const report = await pool.query<{ report_id: string }>(
            `INSERT INTO public.reports (reporter_id, target_type, target_id, reason, status, resolved_at)
             VALUES ($1, 'post', $2, 'spam', 'resolved', now()) RETURNING report_id`,
            [NORMAL, ids.new]
        );
        ids.report = report.rows[0]!.report_id;
        await pool.query(
            `INSERT INTO public.moderation_actions (moderator_id, action, target_type, target_id, report_id)
             VALUES ($1, 'hide_content', 'post', $2, $3)`,
            [MOD, ids.new, ids.report]
        );
    });

    afterAll(async () => {
        await pool.end();
    });

    const hidden = (qs = '', userId = MOD) =>
        request(app)
            .get(`/admin/users/${author}/hidden-content${qs}`)
            .set(as(userId));

    it('devuelve los posts y comentarios ocultos, del más reciente al más antiguo', async () => {
        const res = await hidden();
        expect(res.status).toBe(200);
        expect(res.body.items.map((item: { id: string }) => item.id)).toEqual([
            ids.new,
            ids.comment,
            ids.old,
        ]);
        expect(res.body.next_cursor).toBeNull();
    });

    it('cada elemento trae extracto, miniatura, dueño del perfil y quién lo ocultó', async () => {
        const [recent, , old] = (await hidden()).body.items;
        expect(recent).toEqual({
            type: 'post',
            id: ids.new,
            hidden_at: '2026-11-05T10:00:00.000Z',
            excerpt: 'oculto reciente',
            media_url: 'https://blob.test/media/new.jpg?sp=r',
            account_owner: { username: 'hid_owner' },
            hidden_by: { id: MOD, username: 'hid_mod' },
            report_id: ids.report,
        });
        expect(old.excerpt).toHaveLength(140);
        expect(old.hidden_by).toBeNull();
    });

    it('pagina con cursor sin repetir ni saltar', async () => {
        const seen: string[] = [];
        let cursor: string | null = null;
        do {
            const res = await hidden(
                `?limit=1${cursor ? `&cursor=${cursor}` : ''}`
            );
            seen.push(...res.body.items.map((item: { id: string }) => item.id));
            cursor = res.body.next_cursor;
        } while (cursor);
        expect(seen).toEqual([ids.new, ids.comment, ids.old]);
    });

    it('restaurar uno → ya no aparece', async () => {
        const res = await request(app)
            .post(`/admin/content/post/${ids.old}/restore`)
            .set(as(MOD))
            .send({});
        expect(res.status).toBe(200);
        const after = (await hidden()).body.items.map(
            (item: { id: string }) => item.id
        );
        expect(after).not.toContain(ids.old);
        expect(after).toHaveLength(2);
    });

    it('usuario sin rol → 403; cursor inválido → 400; usuario inexistente → 404', async () => {
        expect((await hidden('', NORMAL)).status).toBe(403);
        expect((await hidden('?cursor=basura')).status).toBe(400);
        expect((await hidden('?limit=500')).status).toBe(400);
        expect(
            (
                await request(app)
                    .get(`/admin/users/${randomUUID()}/hidden-content`)
                    .set(as(MOD))
            ).status
        ).toBe(404);
    });
});
