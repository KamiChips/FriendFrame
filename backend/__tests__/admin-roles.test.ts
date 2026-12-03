import { randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createStaffRoleLookup } from '../src/db/staff-roles.js';
import { createDatabase, type Database } from '../src/db/with-user.js';

const ADMIN = 'aa000000-0000-4000-8000-0000000000aa';
const MOD = 'ab000000-0000-4000-8000-0000000000ab';

const as = (userId: string) => ({
    Authorization: `Bearer ${userId}.e30.firma`,
});

describe('bitácora y roles sin base', () => {
    const app = createApp({
        nodeEnv: 'test',
        db: {
            withUser: async () => {
                throw new Error('no se usa');
            },
            withSystem: async () => {
                throw new Error('no se usa');
            },
        },
        verifyToken: async (token) => ({ id: token.split('.')[0] ?? '' }),
        getStaffRole: async (userId) =>
            userId === ADMIN ? 'admin' : userId === MOD ? 'moderator' : null,
        getAccountStatus: async () => ({
            status: 'active',
            suspendedUntil: null,
        }),
    });

    it('un moderador no ve la bitácora, el equipo ni cambia roles', async () => {
        expect(
            (await request(app).get('/admin/roles').set(as(MOD))).status
        ).toBe(403);
        expect(
            (await request(app).get('/admin/audit').set(as(MOD))).status
        ).toBe(403);
        expect(
            (await request(app).post('/admin/roles').set(as(MOD)).send({}))
                .status
        ).toBe(403);
        expect(
            (await request(app).delete(`/admin/roles/${ADMIN}`).set(as(MOD)))
                .status
        ).toBe(403);
    });

    it.each([
        ['action=borrar'],
        ['from=ayer'],
        ['limit=500'],
        ['cursor=x'],
        ['email=x'],
    ])('GET /admin/audit?%s → 400', async (qs) => {
        expect(
            (await request(app).get(`/admin/audit?${qs}`).set(as(ADMIN))).status
        ).toBe(400);
    });
});

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('bitácora y roles (Postgres)', () => {
    const pool = new pg.Pool({ connectionString: url, max: 3 });
    const db: Database = createDatabase(pool);
    const lookup = createStaffRoleLookup(db);
    const app = createApp({
        nodeEnv: 'test',
        db,
        verifyToken: async (token) => ({ id: token.split('.')[0] ?? '' }),
        getStaffRole: async (userId) =>
            userId === ADMIN ? 'admin' : lookup(userId),
        getAccountStatus: async () => ({
            status: 'active',
            suspendedUntil: null,
        }),
    });
    let candidate: string;
    let savedRoles: {
        user_id: string;
        role: string;
        granted_by: string | null;
    }[] = [];

    beforeAll(async () => {
        await pool.query(
            `INSERT INTO public.users (user_id, full_name, username, email) VALUES
             ($1, 'Admin', 'roles_admin', 'roles_admin@test.local'),
             ($2, 'Mod', 'roles_mod', 'roles_mod@test.local')
             ON CONFLICT (user_id) DO NOTHING`,
            [ADMIN, MOD]
        );
        await pool.query(
            `INSERT INTO public.user_roles (user_id, role) VALUES ($1, 'admin')
             ON CONFLICT (user_id) DO NOTHING`,
            [ADMIN]
        );
    });

    async function newUser() {
        const id = randomUUID();
        await pool.query(
            `INSERT INTO public.users (user_id, full_name, username, email)
             VALUES ($1, 'Candidata', $2, $3)`,
            [id, `roles_${id.slice(0, 8)}`, `${id}@test.local`]
        );
        return id;
    }

    afterEach(async () => {
        for (const row of savedRoles) {
            await pool.query(
                `INSERT INTO public.user_roles (user_id, role, granted_by)
                 VALUES ($1, $2::public.staff_role, $3) ON CONFLICT (user_id) DO NOTHING`,
                [row.user_id, row.role, row.granted_by]
            );
        }
        savedRoles = [];
    });

    afterAll(async () => {
        await pool.end();
    });

    const grant = (userId: string, role: string, by = ADMIN) =>
        request(app)
            .post('/admin/roles')
            .set(as(by))
            .send({ user_id: userId, role });
    const revoke = (userId: string, by = ADMIN) =>
        request(app).delete(`/admin/roles/${userId}`).set(as(by));
    const roleLogs = (userId: string) =>
        pool
            .query<{ action: string; role: string; moderator_id: string }>(
                `SELECT action, role, moderator_id FROM public.moderation_actions
                 WHERE target_type = 'profile' AND target_id = $1
                   AND action IN ('grant_role', 'revoke_role')
                 ORDER BY created_at`,
                [userId]
            )
            .then(({ rows }) => rows);

    it('el admin le da moderador a X → X entra al panel; al quitarlo ya no', async () => {
        candidate = await newUser();
        expect(
            (await request(app).get('/admin/me').set(as(candidate))).status
        ).toBe(403);

        const res = await grant(candidate, 'moderator');
        expect(res.status).toBe(201);
        expect(res.body).toEqual({ user_id: candidate, role: 'moderator' });
        expect(
            (await request(app).get('/admin/me').set(as(candidate))).status
        ).toBe(200);

        expect((await revoke(candidate)).status).toBe(204);
        expect(
            (await request(app).get('/admin/me').set(as(candidate))).status
        ).toBe(403);

        expect(await roleLogs(candidate)).toEqual([
            { action: 'grant_role', role: 'moderator', moderator_id: ADMIN },
            { action: 'revoke_role', role: 'moderator', moderator_id: ADMIN },
        ]);
    });

    it('cambiar de moderador a admin queda registrado; repetirlo → 409', async () => {
        const id = await newUser();
        await grant(id, 'moderator');
        expect((await grant(id, 'admin')).status).toBe(201);
        expect((await grant(id, 'admin')).status).toBe(409);
        expect((await roleLogs(id)).map((log) => log.role)).toEqual([
            'moderator',
            'admin',
        ]);
        await revoke(id);
    });

    it('un admin no puede quitarse ni cambiarse su propio rol', async () => {
        const remove = await revoke(ADMIN);
        expect(remove.status).toBe(400);
        expect(remove.body.error).toBe('CANNOT_REMOVE_OWN_ROLE');

        const demote = await grant(ADMIN, 'moderator');
        expect(demote.status).toBe(400);
        expect(demote.body.error).toBe('CANNOT_CHANGE_OWN_ROLE');
    });

    it('quitar el rol al único admin → 400 LAST_ADMIN', async () => {
        const { rows } = await pool.query(
            "DELETE FROM public.user_roles WHERE role = 'admin' RETURNING user_id, role::text, granted_by"
        );
        savedRoles = rows;
        const onlyAdmin = await newUser();
        await pool.query(
            "INSERT INTO public.user_roles (user_id, role) VALUES ($1, 'admin')",
            [onlyAdmin]
        );

        const res = await revoke(onlyAdmin);
        expect(res.status).toBe(400);
        expect(res.body.error).toBe('LAST_ADMIN');
        const demote = await grant(onlyAdmin, 'moderator');
        expect(demote.body.error).toBe('LAST_ADMIN');

        await pool.query('DELETE FROM public.user_roles WHERE user_id = $1', [
            onlyAdmin,
        ]);
    });

    it('no se da rol a cuentas sancionadas ni a usuarios inexistentes', async () => {
        const id = await newUser();
        await pool.query(
            "UPDATE public.users SET account_status = 'banned' WHERE user_id = $1",
            [id]
        );
        expect((await grant(id, 'moderator')).body.error).toBe(
            'ACCOUNT_SANCTIONED'
        );
        expect((await grant(randomUUID(), 'moderator')).status).toBe(404);
        expect((await revoke(randomUUID())).status).toBe(404);
    });

    it('la bitácora filtra por moderador y acción, y pagina sin repetir', async () => {
        const id = await newUser();
        await grant(id, 'moderator');
        await revoke(id);

        const filtered = await request(app)
            .get(`/admin/audit?moderator_id=${ADMIN}&action=revoke_role`)
            .set(as(ADMIN));
        expect(filtered.status).toBe(200);
        expect(
            filtered.body.entries.every(
                (e: { action: string; moderator: { id: string } }) =>
                    e.action === 'revoke_role' && e.moderator.id === ADMIN
            )
        ).toBe(true);
        const mine = filtered.body.entries.find(
            (e: { target: { id: string } }) => e.target.id === id
        );
        expect(mine).toMatchObject({
            moderator: { username: 'roles_admin' },
            target: { type: 'profile', username: `roles_${id.slice(0, 8)}` },
            role: 'moderator',
        });
        expect(filtered.body.total).toBeGreaterThanOrEqual(1);
        expect(filtered.body.range.to).not.toBeNull();

        const seen: string[] = [];
        let cursor: string | null = null;
        let pages = 0;
        do {
            const res = await request(app)
                .get(
                    `/admin/audit?moderator_id=${ADMIN}&limit=2${cursor ? `&cursor=${cursor}` : ''}`
                )
                .set(as(ADMIN));
            seen.push(...res.body.entries.map((e: { id: string }) => e.id));
            cursor = res.body.next_cursor;
            pages++;
        } while (cursor && pages < 50);
        expect(new Set(seen).size).toBe(seen.length);

        const all = await request(app)
            .get(`/admin/audit?moderator_id=${ADMIN}`)
            .set(as(ADMIN));
        expect(seen.length).toBe(Math.min(all.body.total, 100));
    });

    it('GET /admin/roles: admins primero, luego por username, sin correo', async () => {
        const id = await newUser();
        await grant(id, 'moderator');

        const res = await request(app).get('/admin/roles').set(as(ADMIN));
        expect(res.status).toBe(200);
        const members: {
            user_id: string;
            username: string;
            role: string;
            is_self: boolean;
        }[] = res.body.members;

        const firstModerator = members.findIndex((m) => m.role === 'moderator');
        expect(
            members.slice(0, firstModerator).every((m) => m.role === 'admin')
        ).toBe(true);
        const mods = members.slice(firstModerator).map((m) => m.username);
        expect([...mods].sort()).toEqual(mods);

        expect(members.find((m) => m.user_id === ADMIN)?.is_self).toBe(true);
        expect(members.find((m) => m.user_id === id)).toMatchObject({
            role: 'moderator',
            granted_by: { username: 'roles_admin' },
            is_self: false,
            is_last_admin: false,
        });
        expect(JSON.stringify(res.body)).not.toMatch(/@test\.local|email/);
        await revoke(id);
    });

    it('con un solo admin → is_last_admin = true en esa fila', async () => {
        const { rows } = await pool.query(
            "DELETE FROM public.user_roles WHERE role = 'admin' AND user_id <> $1 RETURNING user_id, role::text, granted_by",
            [ADMIN]
        );
        savedRoles = rows;

        const res = await request(app).get('/admin/roles').set(as(ADMIN));
        const admins = res.body.members.filter(
            (m: { role: string }) => m.role === 'admin'
        );
        expect(admins).toHaveLength(1);
        expect(admins[0]).toMatchObject({
            user_id: ADMIN,
            is_last_admin: true,
            is_self: true,
        });
    });
});
