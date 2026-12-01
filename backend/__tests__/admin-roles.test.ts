import request from 'supertest';
import { describe, it, expect, vi } from 'vitest';
import type { RequestHandler } from 'express';
import { createApp } from '../src/app.js';
import { teamResponseSchema } from '../src/schemas/team-schema.js';
import type { RoleRow } from '../src/types/roles.js';

const row = (
    o: Pick<RoleRow, 'user_id' | 'username' | 'role'> & Partial<RoleRow>
): RoleRow => ({
    profile_pic: null,
    granted_by_username: 'root',
    granted_at: '2026-01-01T00:00:00.000Z',
    ...o,
});

// Sesión falsa: el usuario llega en el header x-test-user (JSON).
// Se monta antes de /admin con registerRoutes, así se usa el requireRole real.
const fakeAuth: RequestHandler = (req, _res, next) => {
    const h = req.get('x-test-user');
    if (h) (req as any).user = JSON.parse(h);
    next();
};

function buildApp(rows: unknown[]) {
    const findAllWithUsers = vi.fn().mockResolvedValue(rows);
    const app = createApp({ nodeEnv: 'test', rolesRepo: { findAllWithUsers } }, (a) =>
        a.use(fakeAuth)
    );
    return { app, findAllWithUsers };
}

const asAdmin = (id = '1') => JSON.stringify({ id, role: 'admin' });
const asMod = (id = '2') => JSON.stringify({ id, role: 'moderator' });

describe('GET /admin/roles', () => {
    const rows = [
        row({ user_id: '3', username: 'zoe', role: 'moderator' }),
        row({ user_id: '1', username: 'carlos', role: 'admin' }),
        row({ user_id: '2', username: 'ana', role: 'moderator' }),
        row({ user_id: '4', username: 'beto', role: 'admin' }),
    ];

    it('1. admin → 200 con la lista (cumple el contrato)', async () => {
        const { app } = buildApp(rows);
        const res = await request(app).get('/admin/roles').set('x-test-user', asAdmin());

        expect(res.status).toBe(200);
        expect(() => teamResponseSchema.parse(res.body)).not.toThrow();
        expect(res.body).toHaveLength(4);
    });

    it('2. moderador → 403 y no consulta la base', async () => {
        const { app, findAllWithUsers } = buildApp(rows);
        const res = await request(app).get('/admin/roles').set('x-test-user', asMod());

        expect(res.status).toBe(403);
        expect(findAllWithUsers).not.toHaveBeenCalled();
    });

    it('sin sesión → 401', async () => {
        const { app } = buildApp(rows);
        const res = await request(app).get('/admin/roles');
        expect(res.status).toBe(401);
    });

    it('3. un solo admin → is_last_admin true solo en esa fila', async () => {
        const { app } = buildApp([
            row({ user_id: '1', username: 'carlos', role: 'admin' }),
            row({ user_id: '2', username: 'ana', role: 'moderator' }),
        ]);
        const res = await request(app).get('/admin/roles').set('x-test-user', asAdmin('1'));

        expect(res.body.find((r: any) => r.user_id === '1').is_last_admin).toBe(true);
        expect(res.body.find((r: any) => r.user_id === '2').is_last_admin).toBe(false);
    });

    it('con varios admins → is_last_admin false en todos', async () => {
        const { app } = buildApp(rows);
        const res = await request(app).get('/admin/roles').set('x-test-user', asAdmin());
        expect(res.body.every((r: any) => r.is_last_admin === false)).toBe(true);
    });

    it('orden: admin primero, luego username', async () => {
        const { app } = buildApp(rows);
        const res = await request(app).get('/admin/roles').set('x-test-user', asAdmin());
        expect(res.body.map((r: any) => r.username)).toEqual(['beto', 'carlos', 'ana', 'zoe']);
    });

    it('is_self solo en la fila del usuario autenticado', async () => {
        const { app } = buildApp(rows);
        const res = await request(app).get('/admin/roles').set('x-test-user', asAdmin('1'));
        expect(res.body.filter((r: any) => r.is_self).map((r: any) => r.user_id)).toEqual(['1']);
    });

    it('no expone email aunque el repo lo devuelva', async () => {
        const { app } = buildApp([
            { ...row({ user_id: '1', username: 'carlos', role: 'admin' }), email: 'x@y.com' },
        ]);
        const res = await request(app).get('/admin/roles').set('x-test-user', asAdmin('1'));
        expect(JSON.stringify(res.body)).not.toMatch(/email|x@y\.com/);
    });
});