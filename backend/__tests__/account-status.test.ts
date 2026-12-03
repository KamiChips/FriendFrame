import express, { type RequestHandler } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { AccountStatus } from '../src/db/account-status.js';
import type { Queryable } from '../src/db/with-user.js';
import { checkAccountStatus } from '../src/middleware/account-status.js';

const TOMORROW = new Date(Date.now() + 24 * 60 * 60 * 1000);

const accounts: Record<string, AccountStatus> = {
    activo: { status: 'active', suspendedUntil: null },
    suspendido: { status: 'suspended', suspendedUntil: TOMORROW },
    baneado: { status: 'banned', suspendedUntil: null },
};
const getAccountStatus = async (userId: string) => accounts[userId] ?? null;

const fakeAuth: RequestHandler = (req, _res, next) => {
    const userId = req.header('x-user');
    if (userId) req.user = { id: userId };
    next();
};

function appWith(lookup = getAccountStatus) {
    const app = express();
    app.get('/feed', fakeAuth, checkAccountStatus(lookup), (_req, res) => {
        res.json({ ok: true });
    });
    app.use(((_err, _req, res, _next) => {
        res.status(500).json({ error: 'INTERNAL_ERROR' });
    }) as express.ErrorRequestHandler);
    return app;
}

describe('checkAccountStatus', () => {
    it('usuario baneado → 403 ACCOUNT_BANNED', async () => {
        const res = await request(appWith())
            .get('/feed')
            .set('x-user', 'baneado');
        expect(res.status).toBe(403);
        expect(res.body).toEqual({ error: 'ACCOUNT_BANNED' });
    });

    it('suspendido hasta mañana → 403 ACCOUNT_SUSPENDED con la fecha', async () => {
        const res = await request(appWith())
            .get('/feed')
            .set('x-user', 'suspendido');
        expect(res.status).toBe(403);
        expect(res.body).toEqual({
            error: 'ACCOUNT_SUSPENDED',
            until: TOMORROW.toISOString(),
        });
    });

    it('cuenta activa → 200', async () => {
        const res = await request(appWith())
            .get('/feed')
            .set('x-user', 'activo');
        expect(res.status).toBe(200);
    });

    it('sin sesión → 401', async () => {
        const res = await request(appWith()).get('/feed');
        expect(res.status).toBe(401);
    });

    it('si falla la consulta → 500, nunca deja pasar', async () => {
        const failing = async () => {
            throw new Error('db caída');
        };
        const res = await request(appWith(failing))
            .get('/feed')
            .set('x-user', 'activo');
        expect(res.status).toBe(500);
    });

    it('sin consulta configurada → 503', async () => {
        const app = express();
        app.get(
            '/feed',
            fakeAuth,
            checkAccountStatus(undefined),
            (_req, res) => {
                res.json({ ok: true });
            }
        );
        const res = await request(app).get('/feed').set('x-user', 'activo');
        expect(res.status).toBe(503);
    });
});

describe('/admin con cuentas sancionadas', () => {
    const app = createApp({
        nodeEnv: 'test',
        db: {
            withUser: async () => {
                throw new Error('no se usa');
            },
            withSystem: (fn) =>
                fn({
                    query: async () => ({ rows: [] }),
                } as unknown as Queryable),
        },
        verifyToken: async (token) => ({ id: token.split('.')[0] ?? '' }),
        getStaffRole: async () => 'moderator',
        getAccountStatus,
    });

    it('un moderador baneado no entra al panel', async () => {
        const res = await request(app)
            .get('/admin/metrics')
            .set('Authorization', 'Bearer baneado.e30.firma');
        expect(res.status).toBe(403);
        expect(res.body).toEqual({ error: 'ACCOUNT_BANNED' });
    });

    it('un moderador activo sí entra', async () => {
        const res = await request(app)
            .get('/admin/metrics')
            .set('Authorization', 'Bearer activo.e30.firma');
        expect(res.status).toBe(200);
    });
});
