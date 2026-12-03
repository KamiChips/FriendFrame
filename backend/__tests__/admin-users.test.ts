import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createAccountStatusLookup } from '../src/db/account-status.js';
import type { StaffRole } from '../src/db/staff-roles.js';
import { createDatabase } from '../src/db/with-user.js';
import { reportsRouter } from '../src/routes/reports.js';

const MOD = '6a6a6a6a-0000-4000-8000-00000000006a';
const MOD2 = '6b6b6b6b-0000-4000-8000-00000000006b';
const ADMIN = '6c6c6c6c-0000-4000-8000-00000000006c';
const CARLOS = '6d6d6d6d-0000-4000-8000-00000000006d';
const VIEWER = '6e6e6e6e-0000-4000-8000-00000000006e';
const OWNER = '6f6f6f6f-0000-4000-8000-00000000006f';
const USERS = [MOD, MOD2, ADMIN, CARLOS, VIEWER, OWNER];
const ROLES: Record<string, StaffRole> = {
    [MOD]: 'moderator',
    [MOD2]: 'moderator',
    [ADMIN]: 'admin',
};

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('usuarios en el panel (Postgres)', () => {
    const pool = new pg.Pool({ connectionString: url, max: 3 });
    const db = createDatabase(pool);
    const app = createApp(
        {
            nodeEnv: 'test',
            db,
            verifyToken: async (token) => ({ id: token.split('.')[0] ?? '' }),
            getStaffRole: async (userId) => ROLES[userId] ?? null,
            getAccountStatus: createAccountStatusLookup(db),
        },
        (app, deps) => {
            app.use(
                reportsRouter({
                    ...deps,
                    db,
                    saveEvidence: async () => 'reports/x',
                })
            );
        }
    );
    const as = (userId: string) => ({
        Authorization: `Bearer ${userId}.e30.firma`,
    });

    beforeAll(async () => {
        await pool.query(
            `INSERT INTO public.users (user_id, full_name, username, email) VALUES
             ($1, 'Mod', 'usr_mod', 'usr_mod@test.local'),
             ($2, 'Mod2', 'usr_mod2', 'usr_mod2@test.local'),
             ($3, 'Admin', 'usr_admin', 'usr_admin@test.local'),
             ($4, 'Carlos Dev', 'usr_carlos', 'usr_carlos@test.local'),
             ($5, 'Viewer', 'usr_viewer', 'usr_viewer@test.local'),
             ($6, 'Owner', 'usr_owner', 'usr_owner@test.local')
             ON CONFLICT (user_id) DO NOTHING`,
            USERS
        );
        await pool.query(
            `INSERT INTO public.follows (follower_id, following_id) VALUES ($1, $2)
             ON CONFLICT DO NOTHING`,
            [VIEWER, CARLOS]
        );
    });

    beforeEach(async () => {
        await pool.query(
            "UPDATE public.users SET account_status = 'active', suspended_until = NULL WHERE user_id = ANY($1)",
            [USERS]
        );
    });

    afterAll(async () => {
        await pool.end();
    });

    async function sanction(
        action: 'warn' | 'suspend' | 'ban',
        by: string,
        notes = 'motivo de prueba'
    ) {
        await pool.query(
            `INSERT INTO public.moderation_actions (moderator_id, action, target_type, target_id, notes, suspend_until)
             VALUES ($1, $2::public.mod_action, 'profile', $3, $4,
                     CASE WHEN $2::text = 'suspend' THEN now() + interval '3 days' END)`,
            [by, action, CARLOS, notes]
        );
        if (action !== 'warn') {
            await pool.query(
                `UPDATE public.users
                 SET account_status = $2::public.account_status,
                     suspended_until = CASE WHEN $2::text = 'suspended' THEN now() + interval '3 days' END
                 WHERE user_id = $1`,
                [CARLOS, action === 'ban' ? 'banned' : 'suspended']
            );
        }
    }

    const restore = (userId: string, body: object, by = MOD) =>
        request(app)
            .post(`/admin/users/${userId}/restore`)
            .set(as(by))
            .send(body);

    it('GET de un usuario: estado, contadores e historial, sin correo', async () => {
        await sanction('warn', MOD, 'primer aviso');
        await sanction('suspend', MOD);

        const res = await request(app)
            .get(`/admin/users/${CARLOS}`)
            .set(as(MOD));
        expect(res.status).toBe(200);
        expect(JSON.stringify(res.body)).not.toMatch(/@test\.local|email/);
        expect(res.body).toMatchObject({
            id: CARLOS,
            username: 'usr_carlos',
            full_name: 'Carlos Dev',
            account_status: 'suspended',
        });
        expect(res.body.active_sanction).toMatchObject({
            action: 'suspend',
            moderator: { id: MOD, username: 'usr_mod' },
        });
        expect(res.body.counts.sanctions).toBeGreaterThanOrEqual(2);
        const dates = res.body.timeline.map((e: { created_at: string }) =>
            Date.parse(e.created_at)
        );
        expect([...dates].sort((a, b) => b - a)).toEqual(dates);
    });

    it('contadores de reportes recibidos y hechos', async () => {
        const { rows } = await pool.query<{ post_id: string }>(
            `INSERT INTO public.posts (author_id, account_owner_id, media)
             VALUES ($1, $2, 'x.jpg') RETURNING post_id`,
            [CARLOS, OWNER]
        );
        await pool.query(
            `INSERT INTO public.reports (reporter_id, target_type, target_id, reason, status, resolved_at)
             VALUES ($1, 'post', $2, 'spam', 'pending', NULL),
                    ($3, 'post', $2, 'spam', 'dismissed', now())`,
            [VIEWER, rows[0]!.post_id, OWNER]
        );
        const res = await request(app)
            .get(`/admin/users/${CARLOS}`)
            .set(as(MOD));
        expect(res.body.counts.reports_received).toBeGreaterThanOrEqual(2);
        expect(res.body.counts.reports_received_targets).toBeGreaterThanOrEqual(
            1
        );

        const owner = await request(app)
            .get(`/admin/users/${OWNER}`)
            .set(as(MOD));
        expect(owner.body.counts.reports_made_dismissed).toBeGreaterThanOrEqual(
            1
        );
    });

    it('restaurar a un usuario baneado → puede usar la API de nuevo', async () => {
        await sanction('ban', MOD);
        expect(
            (await request(app).get('/reports/me').set(as(CARLOS))).status
        ).toBe(403);

        const res = await restore(CARLOS, { notes: 'Fue un error' });
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ id: CARLOS, account_status: 'active' });
        expect(
            (await request(app).get('/reports/me').set(as(CARLOS))).status
        ).toBe(200);

        const { rows } = await pool.query(
            `SELECT notes FROM public.moderation_actions
             WHERE target_id = $1 AND action = 'restore' ORDER BY created_at DESC LIMIT 1`,
            [CARLOS]
        );
        expect(rows[0].notes).toBe('Fue un error');
    });

    it('restaurar sin notas → 400', async () => {
        await sanction('suspend', MOD);
        expect((await restore(CARLOS, {})).status).toBe(400);
        expect((await restore(CARLOS, { notes: '   ' })).status).toBe(400);
    });

    it('solo un admin revierte la sanción que aplicó otro moderador', async () => {
        await sanction('suspend', MOD2);
        const res = await restore(CARLOS, { notes: 'No me corresponde' });
        expect(res.status).toBe(403);
        expect(res.body.error).toBe('ONLY_ADMIN_CAN_RESTORE');

        expect(
            (await restore(CARLOS, { notes: 'Revisado por admin' }, ADMIN))
                .status
        ).toBe(200);
    });

    it('un usuario sin sanción → 409', async () => {
        const res = await restore(VIEWER, { notes: 'Nada que revertir' });
        expect(res.status).toBe(409);
    });

    it('restaurar un post oculto → vuelve a aparecer en el feed', async () => {
        const { rows } = await pool.query<{ post_id: string }>(
            `INSERT INTO public.posts (author_id, account_owner_id, media, hidden_at)
             VALUES ($1, $2, 'y.jpg', now()) RETURNING post_id`,
            [CARLOS, OWNER]
        );
        const post = rows[0]!.post_id;
        await pool.query(
            `INSERT INTO public.moderation_actions (moderator_id, action, target_type, target_id)
             VALUES ($1, 'hide_content', 'post', $2)`,
            [MOD, post]
        );
        const inFeed = () =>
            pool
                .query(
                    'SELECT 1 FROM public.get_home_feed($1, 100) WHERE id = $2',
                    [VIEWER, post]
                )
                .then(({ rows }) => rows.length > 0);
        expect(await inFeed()).toBe(false);

        const other = await request(app)
            .post(`/admin/content/post/${post}/restore`)
            .set(as(MOD2))
            .send({});
        expect(other.status).toBe(403);

        const res = await request(app)
            .post(`/admin/content/post/${post}/restore`)
            .set(as(MOD))
            .send({ notes: 'Revisado' });
        expect(res.status).toBe(200);
        expect(await inFeed()).toBe(true);

        const again = await request(app)
            .post(`/admin/content/post/${post}/restore`)
            .set(as(MOD))
            .send({});
        expect(again.status).toBe(404);
    });

    it('tipos o ids inválidos → 400; usuario inexistente → 404', async () => {
        expect(
            (
                await request(app)
                    .post(`/admin/content/profile/${CARLOS}/restore`)
                    .set(as(MOD))
                    .send({})
            ).status
        ).toBe(400);
        expect(
            (await request(app).get('/admin/users/no-es-uuid').set(as(MOD)))
                .status
        ).toBe(400);
        expect(
            (
                await request(app)
                    .get('/admin/users/99999999-0000-4000-8000-000000000099')
                    .set(as(MOD))
            ).status
        ).toBe(404);
    });
});
