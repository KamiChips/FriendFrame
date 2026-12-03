import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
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
import type { StaffRole } from '../src/db/staff-roles.js';
import { createDatabase } from '../src/db/with-user.js';
import {
    createModerationPool,
    createModerationSync,
    ModerationSyncError,
    type ModerationChange,
} from '../src/services/moderation-sync.js';

const MOD = 'f1f1f1f1-0000-4000-8000-0000000000f1';
const AUTHOR = 'f2f2f2f2-0000-4000-8000-0000000000f2';
const REPORTER = 'f3f3f3f3-0000-4000-8000-0000000000f3';
const USERS = [MOD, AUTHOR, REPORTER];
const ROLES: Record<string, StaffRole> = { [MOD]: 'moderator' };

describe('createModerationSync', () => {
    const fakePool = (result: unknown) => {
        const query = vi.fn(async () => {
            if (result instanceof Error) throw result;
            return { rows: [{ applied: result }] };
        });
        return { query } as unknown as pg.Pool & {
            query: typeof query;
        };
    };

    it('oculta contenido con la función de Supabase', async () => {
        const pool = fakePool(true);
        const hiddenAt = new Date('2026-12-03T10:00:00Z');
        const applied = await createModerationSync(pool)({
            kind: 'content',
            type: 'comment',
            id: AUTHOR,
            hiddenAt,
        });
        expect(applied).toBe(true);
        expect(pool.query).toHaveBeenCalledWith(
            'SELECT moderation.set_content_hidden($1, $2, $3) AS applied',
            ['comment', AUTHOR, hiddenAt]
        );
    });

    it('cambia el estado de la cuenta', async () => {
        const pool = fakePool(false);
        const applied = await createModerationSync(pool)({
            kind: 'account',
            userId: AUTHOR,
            status: 'banned',
            suspendedUntil: null,
        });
        expect(applied).toBe(false);
        expect(pool.query).toHaveBeenCalledWith(
            'SELECT moderation.set_account_status($1, $2::public.account_status, $3) AS applied',
            [AUTHOR, 'banned', null]
        );
    });

    it('un error de Supabase se vuelve ModerationSyncError', async () => {
        const sync = createModerationSync(fakePool(new Error('ECONNRESET')));
        await expect(
            sync({
                kind: 'account',
                userId: AUTHOR,
                status: 'active',
                suspendedUntil: null,
            })
        ).rejects.toBeInstanceOf(ModerationSyncError);
    });
});

describe('createModerationPool', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ff-ca-'));
    const caFile = join(dir, 'ca.crt');
    writeFileSync(caFile, 'CERTIFICADO');

    it('verifica TLS con el CA de Supabase y quita sslmode de la URL', async () => {
        const pool = createModerationPool(
            'postgresql://moderation_sync.ref:x@pooler.supabase.com:5432/postgres?sslmode=require&sslrootcert=otro.crt',
            pathToFileURL(caFile)
        );
        expect(pool.options.connectionString).not.toMatch(/ssl/);
        expect(pool.options.ssl).toEqual({
            ca: 'CERTIFICADO',
            rejectUnauthorized: true,
        });
        expect(pool.options.max).toBe(2);
        await pool.end();
    });

    it('sin el certificado falla con un mensaje claro', () => {
        expect(() =>
            createModerationPool(
                'postgresql://u:x@localhost/postgres',
                pathToFileURL(join(dir, 'no-existe.crt'))
            )
        ).toThrow(/supabase-ca\.crt/);
    });
});

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)(
    'sincronización con Supabase desde el panel (Postgres)',
    () => {
        const pool = new pg.Pool({ connectionString: url, max: 3 });
        const db = createDatabase(pool);
        const changes: ModerationChange[] = [];
        let failing = false;

        const app = createApp({
            nodeEnv: 'test',
            db,
            verifyToken: async (token) => ({ id: token.split('.')[0] ?? '' }),
            getStaffRole: async (userId) => ROLES[userId] ?? null,
            getAccountStatus: async () => ({
                status: 'active',
                suspendedUntil: null,
            }),
            syncModeration: async (change) => {
                if (failing)
                    throw new ModerationSyncError('SUPABASE_SYNC_FAILED');
                changes.push(change);
                return true;
            },
        });
        const as = { Authorization: `Bearer ${MOD}.e30.firma` };

        beforeAll(async () => {
            await pool.query(
                `INSERT INTO public.users (user_id, full_name, username, email) VALUES
             ($1, 'Mod', 'sync_mod', 'sync_mod@test.local'),
             ($2, 'Autor', 'sync_author', 'sync_author@test.local'),
             ($3, 'R', 'sync_r', 'sync_r@test.local')
             ON CONFLICT (user_id) DO NOTHING`,
                USERS
            );
            await pool.query(
                `INSERT INTO public.user_roles (user_id, role) VALUES ($1, 'moderator')
             ON CONFLICT (user_id) DO NOTHING`,
                [MOD]
            );
        });

        beforeEach(async () => {
            changes.length = 0;
            failing = false;
            await pool.query(
                "UPDATE public.users SET account_status = 'active', suspended_until = NULL WHERE user_id = ANY($1)",
                [USERS]
            );
        });

        afterAll(async () => {
            await pool.end();
        });

        async function newPost(hidden = false) {
            const { rows } = await pool.query<{ post_id: string }>(
                `INSERT INTO public.posts (author_id, account_owner_id, media, hidden_at)
             VALUES ($1, $1, 'x.jpg', CASE WHEN $2 THEN now() - interval '1 day' END)
             RETURNING post_id`,
                [AUTHOR, hidden]
            );
            return rows[0]!.post_id;
        }

        async function newReport(type: string, target: string) {
            const { rows } = await pool.query<{ report_id: string }>(
                `INSERT INTO public.reports (reporter_id, target_type, target_id, reason, status, assigned_to)
             VALUES ($1, $2, $3, 'spam', 'in_review', $4)
             RETURNING report_id`,
                [REPORTER, type, target, MOD]
            );
            return rows[0]!.report_id;
        }

        const act = (reportId: string, body: object) =>
            request(app)
                .post(`/admin/reports/${reportId}/actions`)
                .set(as)
                .send(body);

        const postHiddenAt = (postId: string) =>
            pool
                .query<{ hidden_at: Date | null }>(
                    'SELECT hidden_at FROM public.posts WHERE post_id = $1',
                    [postId]
                )
                .then(({ rows }) => rows[0]!.hidden_at);

        const authorStatus = () =>
            pool
                .query<{
                    account_status: string;
                    suspended_until: Date | null;
                }>(
                    'SELECT account_status, suspended_until FROM public.users WHERE user_id = $1',
                    [AUTHOR]
                )
                .then(({ rows }) => rows[0]!);

        it('ocultar un post manda la misma fecha a Supabase', async () => {
            const post = await newPost();
            const res = await act(await newReport('post', post), {
                action: 'hide_content',
            });
            expect(res.status).toBe(200);
            expect(changes).toEqual([
                {
                    kind: 'content',
                    type: 'post',
                    id: post,
                    hiddenAt: await postHiddenAt(post),
                },
            ]);
        });

        it('un post que ya estaba oculto se vuelve a mandar con su fecha original', async () => {
            const post = await newPost(true);
            const before = await postHiddenAt(post);
            const res = await act(await newReport('post', post), {
                action: 'hide_content',
            });
            expect(res.status).toBe(200);
            expect(await postHiddenAt(post)).toEqual(before);
            expect(changes).toEqual([
                { kind: 'content', type: 'post', id: post, hiddenAt: before },
            ]);
        });

        it('suspender y banear llegan a Supabase', async () => {
            const res = await act(await newReport('post', await newPost()), {
                action: 'suspend',
                suspend_days: 3,
            });
            expect(res.status).toBe(200);
            const { suspended_until } = await authorStatus();
            expect(changes).toEqual([
                {
                    kind: 'account',
                    userId: AUTHOR,
                    status: 'suspended',
                    suspendedUntil: suspended_until,
                },
            ]);

            changes.length = 0;
            const ban = await act(await newReport('post', await newPost()), {
                action: 'ban',
                notes: 'Spam repetido tras suspensión',
            });
            expect(ban.status).toBe(200);
            expect(changes).toEqual([
                {
                    kind: 'account',
                    userId: AUTHOR,
                    status: 'banned',
                    suspendedUntil: null,
                },
            ]);
        });

        it('si Supabase falla → 503 y en Azure no cambia nada', async () => {
            failing = true;
            const post = await newPost();
            const reportId = await newReport('post', post);

            const hide = await act(reportId, { action: 'hide_content' });
            expect(hide.status).toBe(503);
            expect(hide.body).toEqual({ error: 'MODERATION_SYNC_UNAVAILABLE' });
            expect(await postHiddenAt(post)).toBeNull();

            const ban = await act(reportId, {
                action: 'ban',
                notes: 'Spam repetido tras suspensión',
            });
            expect(ban.status).toBe(503);
            expect((await authorStatus()).account_status).toBe('active');

            const { rows } = await pool.query(
                `SELECT r.status, (SELECT count(*)::int FROM public.moderation_actions a WHERE a.report_id = r.report_id) AS logged
             FROM public.reports r WHERE r.report_id = $1`,
                [reportId]
            );
            expect(rows[0]).toEqual({ status: 'in_review', logged: 0 });
        });

        it('restaurar usuario y contenido también se sincroniza', async () => {
            await pool.query(
                "UPDATE public.users SET account_status = 'banned' WHERE user_id = $1",
                [AUTHOR]
            );
            failing = true;
            const blocked = await request(app)
                .post(`/admin/users/${AUTHOR}/restore`)
                .set(as)
                .send({ notes: 'Apelación aceptada' });
            expect(blocked.status).toBe(503);
            expect((await authorStatus()).account_status).toBe('banned');

            failing = false;
            const user = await request(app)
                .post(`/admin/users/${AUTHOR}/restore`)
                .set(as)
                .send({ notes: 'Apelación aceptada' });
            expect(user.status).toBe(200);

            const post = await newPost(true);
            const content = await request(app)
                .post(`/admin/content/post/${post}/restore`)
                .set(as)
                .send({});
            expect(content.status).toBe(200);
            expect(changes).toEqual([
                {
                    kind: 'account',
                    userId: AUTHOR,
                    status: 'active',
                    suspendedUntil: null,
                },
                { kind: 'content', type: 'post', id: post, hiddenAt: null },
            ]);
        });
    }
);
