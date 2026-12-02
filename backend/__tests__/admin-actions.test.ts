import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { StaffRole } from '../src/db/staff-roles.js';
import {
    createDatabase,
    type Database,
    type Queryable,
} from '../src/db/with-user.js';

const MOD = '4a4a4a4a-0000-4000-8000-00000000004a';
const MOD2 = '4b4b4b4b-0000-4000-8000-00000000004b';
const ADMIN = '4c4c4c4c-0000-4000-8000-00000000004c';
const AUTHOR = '4d4d4d4d-0000-4000-8000-00000000004d';
const REPORTER = '4e4e4e4e-0000-4000-8000-00000000004e';
const REPORTER2 = '4f4f4f4f-0000-4000-8000-00000000004f';
const OWNER = '5a5a5a5a-0000-4000-8000-00000000005a';
const USERS = [MOD, MOD2, ADMIN, AUTHOR, REPORTER, REPORTER2, OWNER];
const ROLES: Record<string, StaffRole> = {
    [MOD]: 'moderator',
    [MOD2]: 'moderator',
    [ADMIN]: 'admin',
};

function buildApp(db: Database) {
    return createApp({
        nodeEnv: 'test',
        db,
        verifyToken: async (token) => ({ id: token.split('.')[0] ?? '' }),
        getStaffRole: async (userId) => ROLES[userId] ?? null,
        getAccountStatus: async () => ({
            status: 'active',
            suspendedUntil: null,
        }),
    });
}

const as = (userId: string) => ({
    Authorization: `Bearer ${userId}.e30.firma`,
});

describe('POST /admin/reports/:id/actions: validación', () => {
    const app = buildApp({
        withUser: async () => {
            throw new Error('no se usa');
        },
        withSystem: async () => {
            throw new Error('no se usa');
        },
    });
    const id = '99999999-0000-4000-8000-000000000099';

    it.each([
        [{ action: 'suspend', suspend_days: 0 }],
        [{ action: 'suspend', suspend_days: 31 }],
        [{ action: 'suspend' }],
        [{ action: 'ban' }],
        [{ action: 'ban', notes: 'corto' }],
        [{ action: 'borrar' }],
        [{ action: 'dismiss', moderator_id: ADMIN }],
    ])('%j → 400', async (body) => {
        const res = await request(app)
            .post(`/admin/reports/${id}/actions`)
            .set(as(MOD))
            .send(body);
        expect(res.status).toBe(400);
    });
});

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('POST /admin/reports/:id/actions (Postgres)', () => {
    const pool = new pg.Pool({ connectionString: url, max: 3 });
    const db = createDatabase(pool);
    const app = buildApp(db);

    beforeAll(async () => {
        await pool.query(
            `INSERT INTO public.users (user_id, full_name, username, email) VALUES
             ($1, 'Mod', 'act_mod', 'act_mod@test.local'),
             ($2, 'Mod2', 'act_mod2', 'act_mod2@test.local'),
             ($3, 'Admin', 'act_admin', 'act_admin@test.local'),
             ($4, 'Autor', 'act_author', 'act_author@test.local'),
             ($5, 'R', 'act_r', 'act_r@test.local'),
             ($6, 'R2', 'act_r2', 'act_r2@test.local'),
             ($7, 'Owner', 'act_owner', 'act_owner@test.local')
             ON CONFLICT (user_id) DO NOTHING`,
            USERS
        );
        await pool.query(
            `INSERT INTO public.user_roles (user_id, role) VALUES
             ($1, 'moderator'), ($2, 'moderator'), ($3, 'admin')
             ON CONFLICT (user_id) DO NOTHING`,
            [MOD, MOD2, ADMIN]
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

    async function newPost(author = AUTHOR) {
        const { rows } = await pool.query<{ post_id: string }>(
            `INSERT INTO public.posts (author_id, account_owner_id, media)
             VALUES ($1, $2, 'x.jpg') RETURNING post_id`,
            [author, OWNER]
        );
        return rows[0]!.post_id;
    }

    async function newReport(
        type: string,
        target: string,
        {
            reporter = REPORTER,
            assigned = MOD as string | null,
            status = 'in_review',
        } = {}
    ) {
        const { rows } = await pool.query<{ report_id: string }>(
            `INSERT INTO public.reports (reporter_id, target_type, target_id, reason, status, assigned_to)
             VALUES ($1, $2, $3, 'spam', $4, $5)
             ON CONFLICT (reporter_id, target_type, target_id) DO UPDATE
             SET status = EXCLUDED.status, assigned_to = EXCLUDED.assigned_to, resolved_at = NULL
             RETURNING report_id`,
            [reporter, type, target, status, assigned]
        );
        return rows[0]!.report_id;
    }

    const act = (reportId: string, body: object, userId = MOD, target = app) =>
        request(target)
            .post(`/admin/reports/${reportId}/actions`)
            .set(as(userId))
            .send(body);

    const reportRow = (reportId: string) =>
        pool
            .query<{ status: string; resolved_at: Date | null }>(
                'SELECT status, resolved_at FROM public.reports WHERE report_id = $1',
                [reportId]
            )
            .then(({ rows }) => rows[0]!);

    const logs = (reportId: string) =>
        pool
            .query<{
                action: string;
                target_type: string;
                target_id: string;
                suspend_until: Date | null;
            }>(
                'SELECT action, target_type, target_id, suspend_until FROM public.moderation_actions WHERE report_id = $1',
                [reportId]
            )
            .then(({ rows }) => rows);

    const author = () =>
        pool
            .query<{ account_status: string; suspended_until: Date | null }>(
                'SELECT account_status, suspended_until FROM public.users WHERE user_id = $1',
                [AUTHOR]
            )
            .then(({ rows }) => rows[0]!);

    it('1. hide_content sobre un post → oculto, reporte resuelto y bitácora', async () => {
        const post = await newPost();
        const id = await newReport('post', post);

        const res = await act(id, { action: 'hide_content', notes: 'Spam' });
        expect(res.status).toBe(200);
        expect(res.body).toEqual({
            report_id: id,
            status: 'resolved',
            closed_count: 1,
        });

        const { rows } = await pool.query(
            'SELECT hidden_at IS NOT NULL AS hidden FROM public.posts WHERE post_id = $1',
            [post]
        );
        expect(rows[0].hidden).toBe(true);
        expect((await reportRow(id)).resolved_at).not.toBeNull();
        expect(await logs(id)).toEqual([
            expect.objectContaining({
                action: 'hide_content',
                target_type: 'post',
                target_id: post,
            }),
        ]);
    });

    it('2. suspend 3 días → suspended_until en 3 días y bitácora sobre el perfil', async () => {
        const id = await newReport('post', await newPost());
        expect(
            (await act(id, { action: 'suspend', suspend_days: 3 })).status
        ).toBe(200);

        const user = await author();
        expect(user.account_status).toBe('suspended');
        const days =
            (user.suspended_until!.getTime() - Date.now()) / 86_400_000;
        expect(days).toBeGreaterThan(2.99);
        expect(days).toBeLessThanOrEqual(3);
        expect(await logs(id)).toEqual([
            expect.objectContaining({
                action: 'suspend',
                target_type: 'profile',
                target_id: AUTHOR,
            }),
        ]);
    });

    it('ban con notas → baneado y reporte resuelto', async () => {
        const id = await newReport('post', await newPost());
        const res = await act(id, {
            action: 'ban',
            notes: 'Acoso repetido a varias cuentas',
        });
        expect(res.status).toBe(200);
        expect((await author()).account_status).toBe('banned');
    });

    it('dismiss → reporte descartado sin tocar al autor', async () => {
        const id = await newReport('post', await newPost());
        const res = await act(id, { action: 'dismiss' });
        expect(res.body.status).toBe('dismissed');
        expect((await reportRow(id)).status).toBe('dismissed');
        expect((await author()).account_status).toBe('active');
    });

    it('5. moderador no asignado → 403', async () => {
        const id = await newReport('post', await newPost(), {
            assigned: MOD2,
        });
        const res = await act(id, { action: 'dismiss' });
        expect(res.status).toBe(403);
        expect(res.body.error).toBe('NOT_ASSIGNED');
        expect((await reportRow(id)).status).toBe('in_review');
    });

    it('un admin puede actuar aunque no tenga el caso', async () => {
        const id = await newReport('post', await newPost(), {
            assigned: null,
            status: 'pending',
        });
        expect((await act(id, { action: 'dismiss' }, ADMIN)).status).toBe(200);
    });

    it('6. moderador intenta banear a un admin → 403', async () => {
        const id = await newReport('profile', ADMIN);
        const res = await act(id, {
            action: 'ban',
            notes: 'No debería poder hacerlo',
        });
        expect(res.status).toBe(403);
        expect(res.body.error).toBe('CANNOT_SANCTION_ADMIN');
    });

    it('un moderador no sanciona a otro moderador; un admin sí', async () => {
        const id = await newReport('profile', MOD2);
        const res = await act(id, { action: 'warn', notes: 'x' });
        expect(res.status).toBe(403);
        expect(res.body.error).toBe('CANNOT_SANCTION_MODERATOR');

        expect((await act(id, { action: 'warn' }, ADMIN)).status).toBe(200);
    });

    it('7. moderador intenta banearse a sí mismo → 403', async () => {
        const id = await newReport('post', await newPost(MOD));
        const res = await act(id, {
            action: 'ban',
            notes: 'Intento de autosanción',
        });
        expect(res.status).toBe(403);
        expect(res.body.error).toBe('CANNOT_SANCTION_SELF');
    });

    it('8. dos reportes al mismo post: resolver uno cierra el otro', async () => {
        const post = await newPost();
        const first = await newReport('post', post);
        const second = await newReport('post', post, {
            reporter: REPORTER2,
            assigned: null,
            status: 'pending',
        });

        const res = await act(first, { action: 'hide_content' });
        expect(res.body.closed_count).toBe(2);
        expect((await reportRow(second)).status).toBe('resolved');
    });

    it('9. si falla la bitácora no se oculta el post ni cambia el reporte', async () => {
        const failingDb: Database = {
            ...db,
            withSystem: (fn) =>
                db.withSystem((tx) =>
                    fn({
                        query: (text: string, params?: unknown[]) => {
                            if (
                                text.includes(
                                    'INSERT INTO public.moderation_actions'
                                )
                            ) {
                                throw new Error('bitácora caída');
                            }
                            return tx.query(text, params);
                        },
                    } as Queryable)
                ),
        };
        const post = await newPost();
        const id = await newReport('post', post);

        const res = await act(
            id,
            { action: 'hide_content' },
            MOD,
            buildApp(failingDb)
        );
        expect(res.status).toBe(500);

        const { rows } = await pool.query(
            'SELECT hidden_at FROM public.posts WHERE post_id = $1',
            [post]
        );
        expect(rows[0].hidden_at).toBeNull();
        expect((await reportRow(id)).status).toBe('in_review');
        expect(await logs(id)).toEqual([]);
    });

    it('reporte ya resuelto → 409; hide_content sobre un perfil → 400; inexistente → 404', async () => {
        const id = await newReport('post', await newPost());
        await act(id, { action: 'dismiss' });
        expect((await act(id, { action: 'dismiss' })).status).toBe(409);

        const profile = await newReport('profile', OWNER);
        const hide = await act(profile, { action: 'hide_content' });
        expect(hide.status).toBe(400);
        expect(hide.body.error).toBe('INVALID_ACTION_FOR_TARGET');

        expect(
            (
                await act('99999999-0000-4000-8000-000000000099', {
                    action: 'dismiss',
                })
            ).status
        ).toBe(404);
    });
});
