import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';

const PANEL = 'https://stapp-friendframe-dev.azurestaticapps.net';
const ok = () => Promise.resolve();

const app = createApp({
    nodeEnv: 'production',
    corsOrigins: [PANEL],
    health: { db: ok, blob: ok },
});

const preflight = (origin: string) =>
    request(app)
        .options('/admin/reports')
        .set('Origin', origin)
        .set('Access-Control-Request-Method', 'GET')
        .set('Access-Control-Request-Headers', 'authorization');

describe('CORS en producción', () => {
    it('el panel recibe su origen exacto, nunca *', async () => {
        const res = await preflight(PANEL);
        expect(res.status).toBe(204);
        expect(res.headers['access-control-allow-origin']).toBe(PANEL);
        expect(res.headers['access-control-allow-credentials']).toBeUndefined();
    });

    it('otro origen no recibe headers CORS y el navegador bloquea la llamada', async () => {
        for (const origin of [
            'https://evil.example',
            `${PANEL}.evil.example`,
            'http://localhost:5173',
            'null',
        ]) {
            const res = await preflight(origin);
            expect(res.headers['access-control-allow-origin']).toBeUndefined();
            expect(
                res.headers['access-control-allow-credentials']
            ).toBeUndefined();
        }

        const get = await request(app)
            .get('/health')
            .set('Origin', 'https://evil.example');
        expect(get.headers['access-control-allow-origin']).toBeUndefined();
    });

    it('fuera de producción se permite localhost para desarrollar', async () => {
        const dev = createApp({ nodeEnv: 'development', corsOrigins: [] });
        const res = await request(dev)
            .options('/admin/reports')
            .set('Origin', 'http://localhost:5173')
            .set('Access-Control-Request-Method', 'GET');
        expect(res.headers['access-control-allow-origin']).toBe(
            'http://localhost:5173'
        );
    });
});
