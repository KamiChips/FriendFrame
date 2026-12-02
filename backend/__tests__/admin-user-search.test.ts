import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createDatabase, type Database } from '../src/db/with-user.js';

const MOD = '7a7a7a7a-0000-4000-8000-00000000007a';
const NORMAL = '7b7b7b7b-0000-4000-8000-00000000007b';

function buildApp(db: Database) {
    return createApp({
        nodeEnv: 'test',
        db,
        verifyToken: async (token) => ({ id: token.split('.')[0] ?? '' }),
        getStaffRole: async (userId) => (userId === MOD ? 'moderator' : null),
        getAccountStatus: async () => ({
            status: 'active',
            suspendedUntil: null,
        }),
    });
}

const as = (userId: string) => ({
    Authorization: `Bearer ${userId}.e30.firma`,
});

describe('GET /admin/users: validación', () => {
    const app = buildApp({
        withUser: async () => {
            throw new Error('no se usa');
        },
        withSystem: async () => {
            throw new Error('no se usa');
        },
    });

    it.each([
        ['q=a'],
        [`q=${'x'.repeat(51)}`],
        ['status=borrado'],
        ['email=x'],
    ])('%s → 400', async (qs) => {
        const res = await request(app).get(`/admin/users?${qs}`).set(as(MOD));
        expect(res.status).toBe(400);
        expect(res.body.error).toBe('VALIDATION_ERROR');
    });

    it('usuario sin rol → 403', async () => {
        const res = await request(app)
            .get('/admin/users?q=car')
            .set(as(NORMAL));
        expect(res.status).toBe(403);
    });
});

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('GET /admin/users (Postgres)', () => {
    const pool = new pg.Pool({ connectionString: url, max: 2 });
    const app = buildApp(createDatabase(pool));

    beforeAll(async () => {
        const users: [string, string, string, string][] = [
            [MOD, 'Mod', 'srch_mod', 'active'],
            [NORMAL, 'Normal', 'srch_normal', 'active'],
            [
                '7c7c7c7c-0000-4000-8000-00000000007c',
                'Carlos Pérez',
                'srch_carlos_dev',
                'active',
            ],
            [
                '7d7d7d7d-0000-4000-8000-00000000007d',
                'Carla',
                'srch_car',
                'banned',
            ],
            [
                '7e7e7e7e-0000-4000-8000-00000000007e',
                'Oscar',
                'srch_oscar',
                'suspended',
            ],
        ];
        for (let i = 0; i < 22; i++) {
            users.push([
                `7f7f7f7f-0000-4000-8000-${String(i).padStart(12, '0')}`,
                `Relleno ${i}`,
                `srchfill_${String(i).padStart(2, '0')}`,
                'active',
            ]);
        }
        for (const [id, name, username, status] of users) {
            await pool.query(
                `INSERT INTO public.users (user_id, full_name, username, email, account_status, suspended_until)
                 VALUES ($1, $2, $3, $4, $5::public.account_status,
                         CASE WHEN $5::text = 'suspended' THEN now() + interval '1 day' END)
                 ON CONFLICT (user_id) DO NOTHING`,
                [id, name, username, `${username}@test.local`, status]
            );
        }
    });

    afterAll(async () => {
        await pool.end();
    });

    const search = (qs: string) =>
        request(app).get(`/admin/users?${qs}`).set(as(MOD));
    const usernames = (body: { users: { username: string }[] }) =>
        body.users.map((user) => user.username);

    it("q='srch_car' → encuentra a @srch_carlos_dev y pone primero la coincidencia exacta", async () => {
        const res = await search('q=srch_car');
        expect(res.status).toBe(200);
        expect(usernames(res.body)).toContain('srch_carlos_dev');
        expect(usernames(res.body)[0]).toBe('srch_car');
    });

    it('también busca por nombre completo', async () => {
        const res = await search('q=Carlos%20P%C3%A9rez');
        expect(usernames(res.body)).toEqual(['srch_carlos_dev']);
    });

    it('q="\' OR 1=1 --" → sin error y sin resultados de más', async () => {
        const res = await search(`q=${encodeURIComponent("' OR 1=1 --")}`);
        expect(res.status).toBe(200);
        expect(res.body.users).toEqual([]);
    });

    it('% y _ se buscan como texto, no como comodines', async () => {
        expect((await search('q=%25%25')).body.users).toEqual([]);
        const underscore = await search('q=srch_c');
        expect(
            usernames(underscore.body).every((u) => u.startsWith('srch_c'))
        ).toBe(true);
        expect(usernames(underscore.body)).not.toContain('srchfill_00');
    });

    it('filtra por estado y trae los campos del panel sin correo', async () => {
        const res = await search('q=srch&status=banned');
        expect(usernames(res.body)).toEqual(['srch_car']);
        expect(Object.keys(res.body.users[0]).sort()).toEqual(
            [
                'account_status',
                'avatar_url',
                'created_at',
                'full_name',
                'id',
                'last_active_at',
                'reports_received',
                'username',
            ].sort()
        );
        expect(JSON.stringify(res.body)).not.toMatch(/@test\.local|email/);
    });

    it('máximo 20 resultados con has_more y total de cuentas', async () => {
        const res = await search('q=srchfill');
        expect(res.body.users).toHaveLength(20);
        expect(res.body.has_more).toBe(true);
        expect(res.body.total_accounts).toBeGreaterThanOrEqual(27);
    });

    it('sin texto lista cuentas, también filtradas por estado', async () => {
        const all = await search('');
        expect(all.status).toBe(200);
        expect(all.body.users.length).toBeGreaterThan(0);

        const suspended = await search('status=suspended');
        expect(
            suspended.body.users.every(
                (u: { account_status: string }) =>
                    u.account_status === 'suspended'
            )
        ).toBe(true);
        expect(usernames(suspended.body)).toContain('srch_oscar');
    });
});
