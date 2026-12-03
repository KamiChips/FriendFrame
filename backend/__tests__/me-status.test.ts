import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { AccountStatus } from '../src/db/account-status.js';

const UNTIL = new Date('2030-01-15T18:00:00.000Z');

const accounts: Record<string, AccountStatus> = {
    activo: { status: 'active', suspendedUntil: null },
    suspendido: { status: 'suspended', suspendedUntil: UNTIL },
    baneado: { status: 'banned', suspendedUntil: null },
};

const app = createApp({
    nodeEnv: 'test',
    verifyToken: async (token) => ({ id: token.split('.')[0] ?? '' }),
    getAccountStatus: async (userId) => accounts[userId] ?? null,
});

const status = (userId?: string) => {
    const req = request(app).get('/me/status');
    return userId
        ? req.set('Authorization', `Bearer ${userId}.e30.firma`)
        : req;
};

describe('GET /me/status', () => {
    it('cuenta activa → 200 sin cache', async () => {
        const res = await status('activo');
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ status: 'active' });
        expect(res.headers['cache-control']).toBe('no-store');
    });

    it('suspendida → 403 con la fecha en que podrá volver', async () => {
        const res = await status('suspendido');
        expect(res.status).toBe(403);
        expect(res.body).toEqual({
            error: 'ACCOUNT_SUSPENDED',
            until: UNTIL.toISOString(),
        });
    });

    it('baneada → 403 ACCOUNT_BANNED', async () => {
        const res = await status('baneado');
        expect(res.status).toBe(403);
        expect(res.body).toEqual({ error: 'ACCOUNT_BANNED' });
    });

    it('sin token → 401', async () => {
        const res = await status();
        expect(res.status).toBe(401);
    });
});
