import { randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createDatabase } from '../src/db/with-user.js';

const MOD = 'e1e1e1e1-0000-4000-8000-0000000000e1';
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('autor del contenido reportado (Postgres)', () => {
    const pool = new pg.Pool({ connectionString: url, max: 3 });
    const db = createDatabase(pool);
    const app = createApp({
        nodeEnv: 'test',
        db,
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
    const reporter = randomUUID();
    const post = randomUUID();
    let report: string;

    beforeAll(async () => {
        await pool.query(
            `INSERT INTO public.users (user_id, full_name, username, email)
             VALUES ($1, 'Mod', 'author_mod', 'author_mod@test.local')
             ON CONFLICT (user_id) DO NOTHING`,
            [MOD]
        );
        for (const id of [author, reporter]) {
            await pool.query(
                `INSERT INTO public.users (user_id, full_name, username, email)
                 VALUES ($1, 'Autor', $2, $3)`,
                [id, `ta_${id.slice(0, 8)}`, `${id}@test.local`]
            );
        }
        await pool.query(
            `INSERT INTO public.posts (post_id, author_id, account_owner_id, media)
             VALUES ($1, $2, $2, 'posts/foto.jpg')`,
            [post, author]
        );
        const { rows } = await pool.query<{ report_id: string }>(
            `INSERT INTO public.reports (reporter_id, target_type, target_id, reason, status, assigned_to)
             VALUES ($1, 'post', $2, 'spam', 'in_review', $3) RETURNING report_id`,
            [reporter, post, MOD]
        );
        report = rows[0]!.report_id;
    });

    afterAll(async () => {
        await pool.end();
    });

    it('el reporte guarda al autor aunque quien reporta no lo envíe', async () => {
        const { rows } = await pool.query(
            'SELECT target_author_id FROM public.reports WHERE report_id = $1',
            [report]
        );
        expect(rows[0].target_author_id).toBe(author);
    });

    it('nadie puede escribir el autor a mano: el trigger lo recalcula', async () => {
        const other = randomUUID();
        await pool.query(
            `INSERT INTO public.users (user_id, full_name, username, email)
             VALUES ($1, 'Otro', $2, $3)`,
            [other, `ta_${other.slice(0, 8)}`, `${other}@test.local`]
        );
        const { rows } = await pool.query<{ target_author_id: string }>(
            `INSERT INTO public.reports (reporter_id, target_type, target_id, reason, target_author_id)
             VALUES ($1, 'post', $2, 'spam', $1) RETURNING target_author_id`,
            [other, post]
        );
        expect(rows[0]!.target_author_id).toBe(author);
    });

    it('si el autor borra el post, el detalle lo muestra y se le puede suspender', async () => {
        await db.withUser(author, (tx) =>
            tx.query('DELETE FROM public.posts WHERE post_id = $1', [post])
        );

        const detail = await request(app)
            .get(`/admin/reports/${report}`)
            .set(as(MOD));
        expect(detail.status).toBe(200);
        expect(detail.body.content.state).toBe('deleted');
        expect(JSON.stringify(detail.body)).toContain(
            `ta_${author.slice(0, 8)}`
        );

        const res = await request(app)
            .post(`/admin/reports/${report}/actions`)
            .set(as(MOD))
            .send({ action: 'suspend', suspend_days: 3 });
        expect(res.status).toBe(200);

        const { rows } = await pool.query(
            'SELECT account_status FROM public.users WHERE user_id = $1',
            [author]
        );
        expect(rows[0].account_status).toBe('suspended');
    });
});
