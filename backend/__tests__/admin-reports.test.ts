import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createDatabase, type Database } from '../src/db/with-user.js';

const MOD = '0a0a0a0a-0000-4000-8000-00000000000a';
const OTHER_MOD = '0b0b0b0b-0000-4000-8000-00000000000b';
const R1 = '0c0c0c0c-0000-4000-8000-00000000000c';
const R2 = '0d0d0d0d-0000-4000-8000-00000000000d';
const AUTHOR = '0e0e0e0e-0000-4000-8000-00000000000e';
const OWNER = '0f0f0f0f-0000-4000-8000-00000000000f';
const P1 = '1a1a1a1a-0000-4000-8000-00000000001a';
const P2 = '1b1b1b1b-0000-4000-8000-00000000001b';
const USERS = [MOD, OTHER_MOD, R1, R2, AUTHOR, OWNER];

function buildApp(db: Database) {
    return createApp({
        nodeEnv: 'test',
        db,
        verifyToken: async (token) => ({ id: token.split('.')[0] ?? '' }),
        getStaffRole: async (userId) =>
            userId === MOD || userId === OTHER_MOD ? 'moderator' : null,
        getAccountStatus: async () => ({
            status: 'active',
            suspendedUntil: null,
        }),
    });
}

const unusedDb = {
    withUser: async () => {
        throw new Error('no se usa');
    },
    withSystem: async () => {
        throw new Error('no se usa');
    },
} as Database;

const asMod = { Authorization: `Bearer ${MOD}.e30.firma` };

describe('GET /admin/reports: validación', () => {
    const app = buildApp(unusedDb);

    it.each([
        ['limit=1000'],
        ['limit=0'],
        ['status=borrado'],
        ['status=pending,borrado'],
        ['status='],
        ['assigned_to=otro'],
        ['since=ayer'],
        ['cursor=no-es-un-cursor'],
        ['user_id=x'],
    ])('rechaza %s con 400 sin tocar la base', async (qs) => {
        const res = await request(app).get(`/admin/reports?${qs}`).set(asMod);
        expect(res.status).toBe(400);
        expect(res.body.error).toBe('VALIDATION_ERROR');
    });

    it('usuario sin rol → 403', async () => {
        const res = await request(app)
            .get('/admin/reports')
            .set('Authorization', `Bearer ${R1}.e30.firma`);
        expect(res.status).toBe(403);
    });
});

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('GET /admin/reports (Postgres)', () => {
    const pool = new pg.Pool({ connectionString: url, max: 2 });
    const app = buildApp(createDatabase(pool));
    const ids: Record<string, string> = {};

    async function cleanup() {
        await pool.query(
            'DELETE FROM public.reports WHERE reporter_id = ANY($1)',
            [USERS]
        );
        await pool.query('DELETE FROM public.posts WHERE post_id IN ($1, $2)', [
            P1,
            P2,
        ]);
        await pool.query('DELETE FROM public.users WHERE user_id = ANY($1)', [
            USERS,
        ]);
    }

    async function report(
        key: string,
        values: {
            reporter: string;
            type: string;
            target: string;
            status?: string;
            assigned?: string | null;
            at: string;
        }
    ) {
        const resolved =
            values.status === 'resolved' || values.status === 'dismissed';
        const { rows } = await pool.query<{ report_id: string }>(
            `INSERT INTO public.reports
                (reporter_id, target_type, target_id, reason, status, assigned_to, created_at, resolved_at)
             VALUES ($1, $2, $3, 'spam', $4, $5, $6, CASE WHEN $7 THEN $6::timestamptz + interval '1 hour' END)
             RETURNING report_id`,
            [
                values.reporter,
                values.type,
                values.target,
                values.status ?? 'pending',
                values.assigned ?? null,
                values.at,
                resolved,
            ]
        );
        ids[key] = rows[0]!.report_id;
    }

    beforeAll(async () => {
        await cleanup();
        await pool.query(
            `INSERT INTO public.users (user_id, full_name, username, email) VALUES
             ($1, 'Mod', 'q_mod', 'q_mod@test.local'),
             ($2, 'Otro Mod', 'q_mod2', 'q_mod2@test.local'),
             ($3, 'R1', 'q_r1', 'q_r1@test.local'),
             ($4, 'R2', 'q_r2', 'q_r2@test.local'),
             ($5, 'Carlos Autor', 'q_author', 'q_author@test.local'),
             ($6, 'Owner', 'q_owner', 'q_owner@test.local')`,
            USERS
        );
        await pool.query(
            `INSERT INTO public.posts (post_id, author_id, account_owner_id, media)
             VALUES ($1, $3, $4, 'a.jpg'), ($2, $3, $4, 'b.jpg')`,
            [P1, P2, AUTHOR, OWNER]
        );
        await report('p1_r1', {
            reporter: R1,
            type: 'post',
            target: P1,
            at: '2030-11-01T10:00:00Z',
        });
        await report('p1_r2', {
            reporter: R2,
            type: 'post',
            target: P1,
            status: 'in_review',
            assigned: MOD,
            at: '2030-11-02T10:00:00Z',
        });
        await report('p2_r1', {
            reporter: R1,
            type: 'post',
            target: P2,
            status: 'resolved',
            at: '2030-11-03T10:00:00Z',
        });
        await report('profile_r2', {
            reporter: R2,
            type: 'profile',
            target: AUTHOR,
            assigned: OTHER_MOD,
            status: 'in_review',
            at: '2030-11-04T10:00:00.123456Z',
        });
        await report('profile_r1', {
            reporter: R1,
            type: 'profile',
            target: AUTHOR,
            at: '2030-11-04T10:00:00.123456Z',
        });
    });

    afterAll(async () => {
        await cleanup();
        await pool.end();
    });

    const get = (qs = '') => request(app).get(`/admin/reports${qs}`).set(asMod);
    const getAll = async (qs: string) => {
        const reports: Record<string, unknown>[] = [];
        let cursor: string | null = null;
        let status = 200;
        do {
            const page = await get(
                `${qs}&limit=100${cursor ? `&cursor=${cursor}` : ''}`
            );
            status = page.status;
            reports.push(...page.body.reports);
            cursor = page.body.next_cursor;
        } while (cursor);
        return { status, body: { reports } };
    };
    const mine = (reports: { report_id: string }[]) =>
        reports
            .map((r) => r.report_id)
            .filter((id) => Object.values(ids).includes(id));

    it('status=pending → solo pendientes', async () => {
        const res = await getAll('?status=pending');
        expect(res.status).toBe(200);
        expect(
            res.body.reports.every(
                (r: { status: string }) => r.status === 'pending'
            )
        ).toBe(true);
        expect(mine(res.body.reports).sort()).toEqual(
            [ids.p1_r1, ids.profile_r1].sort()
        );
    });

    it('since → solo los creados después', async () => {
        const res = await getAll('?since=2030-11-03T12:00:00Z');
        expect(mine(res.body.reports).sort()).toEqual(
            [ids.profile_r1, ids.profile_r2].sort()
        );
    });

    it('assigned_to=me → solo los del moderador', async () => {
        const res = await getAll('?assigned_to=me');
        expect(mine(res.body.reports)).toEqual([ids.p1_r2]);
    });

    it('recorrer todas las páginas no repite ni salta reportes', async () => {
        const seen: string[] = [];
        let cursor: string | null = null;
        do {
            const qs: string = `?since=2030-10-31T00:00:00Z&limit=2${cursor ? `&cursor=${cursor}` : ''}`;
            const res = await get(qs);
            expect(res.status).toBe(200);
            seen.push(...mine(res.body.reports));
            cursor = res.body.next_cursor;
        } while (cursor);

        expect(seen).toHaveLength(5);
        expect(new Set(seen).size).toBe(5);
    });

    it('cada fila trae reportante, dueño, asignado y conteo, sin contenido ni evidencia', async () => {
        const res = await getAll('?target_type=post');
        const row = res.body.reports.find(
            (r: { report_id: string }) => r.report_id === ids.p1_r2
        );

        expect(Object.keys(row).sort()).toEqual(
            [
                'assigned_to',
                'created_at',
                'reason',
                'report_id',
                'reporter',
                'status',
                'target_id',
                'target_owner',
                'target_report_count',
                'target_type',
            ].sort()
        );
        expect(row.reporter).toEqual({ username: 'q_r2' });
        expect(row.target_owner).toEqual({
            id: AUTHOR,
            username: 'q_author',
            full_name: 'Carlos Autor',
            avatar_url: null,
        });
        expect(row.assigned_to).toEqual({ id: MOD, username: 'q_mod' });
        expect(row.target_report_count).toBe(2);
    });

    it('el dueño de un perfil reportado es el propio perfil', async () => {
        const res = await getAll('?target_type=profile');
        const row = res.body.reports.find(
            (r: { report_id: string }) => r.report_id === ids.profile_r1
        );
        expect(row.target_owner.username).toBe('q_author');
        expect(row.assigned_to).toBeNull();
    });

    it('status acepta varios estados separados por coma', async () => {
        const res = await getAll('?status=resolved,dismissed,in_review');
        expect(mine(res.body.reports).sort()).toEqual(
            [ids.p1_r2, ids.p2_r1, ids.profile_r2].sort()
        );
    });

    it('total respeta los filtros y open_count cuenta pendientes y en revisión', async () => {
        const since = '2030-10-31T00:00:00Z';
        const resolved = await get(`?since=${since}&status=resolved`);
        const { rows } = await pool.query<{
            resolved: number;
            open: number;
        }>(
            `SELECT
                count(*) FILTER (WHERE status = 'resolved' AND created_at > $1)::int AS resolved,
                count(*) FILTER (WHERE status IN ('pending', 'in_review'))::int AS open
             FROM public.reports`,
            [since]
        );

        expect(resolved.body.total).toBe(rows[0]!.resolved);
        expect(resolved.body.open_count).toBe(rows[0]!.open);
        expect(resolved.body.total).toBeGreaterThanOrEqual(1);
    });
});
