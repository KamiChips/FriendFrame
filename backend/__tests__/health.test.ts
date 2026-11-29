import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';

const ok = () => Promise.resolve();
const fail = () =>
    Promise.reject(
        new Error('password authentication failed for user "app_user"')
    );

describe('GET /health', () => {
    it('200 cuando la base y el blob responden', async () => {
        const res = await request(
            createApp({ health: { db: ok, blob: ok } })
        ).get('/health');
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ status: 'ok', db: 'ok', blob: 'ok' });
        expect(res.headers['cache-control']).toBe('no-store');
    });

    it('503 cuando la base falla, sin filtrar el error', async () => {
        const res = await request(
            createApp({ health: { db: fail, blob: ok } })
        ).get('/health');
        expect(res.status).toBe(503);
        expect(res.body).toEqual({ status: 'error', db: 'error', blob: 'ok' });
        expect(JSON.stringify(res.body)).not.toContain('app_user');
    });

    it('503 cuando el blob falla', async () => {
        const res = await request(
            createApp({ health: { db: ok, blob: fail } })
        ).get('/health');
        expect(res.status).toBe(503);
        expect(res.body.blob).toBe('error');
    });
});
