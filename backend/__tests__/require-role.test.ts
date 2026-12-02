import express, { type RequestHandler } from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StaffRole } from '../src/db/staff-roles.js';
import { createRequireRole } from '../src/middleware/require-role.js';

const roles = new Map<string, StaffRole>();
const getStaffRole = vi.fn(async (userId: string) => roles.get(userId) ?? null);

// Sustituye a authenticate: el header indica qué usuario hace la petición
const fakeAuth: RequestHandler = (req, _res, next) => {
    const userId = req.header('x-user');
    if (userId) req.user = { id: userId };
    next();
};

function buildApp() {
    const requireRole = createRequireRole(getStaffRole);
    const admin = express.Router();
    admin.use(fakeAuth, requireRole('moderator'));
    admin.get('/reports', (_req, res) => {
        res.json({ ok: true });
    });
    admin.get('/audit', requireRole('admin'), (_req, res) => {
        res.json({ ok: true });
    });

    const app = express();
    app.use('/admin', admin);
    app.use(((err, _req, res, _next) => {
        res.status(500).json({ error: 'INTERNAL_ERROR', message: err.message });
    }) as express.ErrorRequestHandler);
    return app;
}

describe('requireRole', () => {
    beforeEach(() => {
        roles.clear();
        roles.set('mod', 'moderator');
        roles.set('admin', 'admin');
        getStaffRole.mockClear();
    });

    it('usuario sin rol → GET /admin/reports → 403', async () => {
        const res = await request(buildApp())
            .get('/admin/reports')
            .set('x-user', 'normal');
        expect(res.status).toBe(403);
        expect(res.body).toEqual({ error: 'FORBIDDEN' });
    });

    it('moderador → GET /admin/reports → 200', async () => {
        const res = await request(buildApp())
            .get('/admin/reports')
            .set('x-user', 'mod');
        expect(res.status).toBe(200);
    });

    it('moderador → GET /admin/audit → 403', async () => {
        const res = await request(buildApp())
            .get('/admin/audit')
            .set('x-user', 'mod');
        expect(res.status).toBe(403);
        expect(res.body).toEqual({ error: 'FORBIDDEN' });
    });

    it('admin → GET /admin/audit → 200', async () => {
        const res = await request(buildApp())
            .get('/admin/audit')
            .set('x-user', 'admin');
        expect(res.status).toBe(200);
    });

    it('quitar el rol a un moderador surte efecto en la siguiente petición', async () => {
        const app = buildApp();
        expect(
            (await request(app).get('/admin/reports').set('x-user', 'mod'))
                .status
        ).toBe(200);

        roles.delete('mod');
        expect(
            (await request(app).get('/admin/reports').set('x-user', 'mod'))
                .status
        ).toBe(403);
    });

    it('consulta el rol una sola vez por petición', async () => {
        await request(buildApp()).get('/admin/audit').set('x-user', 'admin');
        expect(getStaffRole).toHaveBeenCalledTimes(1);
    });

    it('mismo 403 exista o no la ruta', async () => {
        const res = await request(buildApp())
            .get('/admin/no-existe')
            .set('x-user', 'normal');
        expect(res.status).toBe(403);
        expect(res.body).toEqual({ error: 'FORBIDDEN' });
    });

    it('sin usuario autenticado → 401', async () => {
        const res = await request(buildApp()).get('/admin/reports');
        expect(res.status).toBe(401);
    });

    it('si falla la consulta del rol → 500, nunca deja pasar', async () => {
        getStaffRole.mockRejectedValueOnce(new Error('db caída'));
        const res = await request(buildApp())
            .get('/admin/reports')
            .set('x-user', 'mod');
        expect(res.status).toBe(500);
    });
});
