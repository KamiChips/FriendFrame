import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { StaffRole } from '../src/db/staff-roles.js';
import type { Database, Queryable } from '../src/db/with-user.js';

const MOD = 'a1a1a1a1-0000-4000-8000-0000000000a1';
const ADMIN = 'b2b2b2b2-0000-4000-8000-0000000000b2';
const NORMAL = 'c3c3c3c3-0000-4000-8000-0000000000c3';
const NO_PROFILE = 'd4d4d4d4-0000-4000-8000-0000000000d4';

const roles: Record<string, StaffRole> = {
    [MOD]: 'moderator',
    [ADMIN]: 'admin',
    [NO_PROFILE]: 'moderator',
};

const profiles: Record<string, object> = {
    [MOD]: {
        user_id: MOD,
        username: 'mod_ana',
        full_name: 'Ana Mod',
        profile_pic: null,
    },
    [ADMIN]: {
        user_id: ADMIN,
        username: 'admin_beto',
        full_name: 'Beto Admin',
        profile_pic: 'beto.jpg',
    },
};

const db: Database = {
    withUser: (userId, fn) =>
        fn({
            query: async () => ({
                rows: profiles[userId] ? [profiles[userId]] : [],
            }),
        } as unknown as Queryable),
    withSystem: async () => {
        throw new Error('no se usa');
    },
};

const app = createApp({
    nodeEnv: 'test',
    verifyToken: async (token) => ({ id: token.split('.')[0] ?? '' }),
    getStaffRole: async (userId) => roles[userId] ?? null,
    getAccountStatus: async () => ({ status: 'active', suspendedUntil: null }),
    db,
});

const me = (userId: string) =>
    request(app)
        .get('/admin/me')
        .set('Authorization', `Bearer ${userId}.e30.firma`);

describe('GET /admin/me', () => {
    it('moderador → 200 con role moderator', async () => {
        const res = await me(MOD);
        expect(res.status).toBe(200);
        expect(res.body).toEqual({
            id: MOD,
            username: 'mod_ana',
            full_name: 'Ana Mod',
            avatar_url: null,
            role: 'moderator',
        });
    });

    it('admin → 200 con role admin', async () => {
        const res = await me(ADMIN);
        expect(res.status).toBe(200);
        expect(res.body.role).toBe('admin');
        expect(res.body.avatar_url).toBe('beto.jpg');
    });

    it('usuario normal → 403', async () => {
        const res = await me(NORMAL);
        expect(res.status).toBe(403);
        expect(res.body).toEqual({ error: 'FORBIDDEN' });
    });

    it('sin token → 401', async () => {
        expect((await request(app).get('/admin/me')).status).toBe(401);
    });

    it('con rol pero sin perfil en users → 404', async () => {
        expect((await me(NO_PROFILE)).status).toBe(404);
    });
});
