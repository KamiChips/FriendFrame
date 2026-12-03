import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';

const ok = () => Promise.resolve();
const health = { db: ok, blob: ok };

const remaining = async (
    app: ReturnType<typeof createApp>,
    forwardedFor: string
) => {
    const res = await request(app)
        .get('/health')
        .set('X-Forwarded-For', forwardedFor);
    return Number(res.headers['x-ratelimit-remaining']);
};

describe('IP del cliente detrás del ingress', () => {
    it('en producción cada cliente tiene su propio límite', async () => {
        const app = createApp({ nodeEnv: 'production', health });
        expect(await remaining(app, '203.0.113.10')).toBe(299);
        expect(await remaining(app, '203.0.113.20')).toBe(299);
        expect(await remaining(app, '203.0.113.10')).toBe(298);
    });

    it('un cliente no puede saltarse el límite inventando X-Forwarded-For', async () => {
        const app = createApp({ nodeEnv: 'production', health });
        expect(await remaining(app, '198.51.100.1, 203.0.113.30')).toBe(299);
        expect(await remaining(app, '198.51.100.2, 203.0.113.30')).toBe(298);
    });

    it('sin proxy de confianza no se usa el header', async () => {
        const app = createApp({ nodeEnv: 'test', health });
        expect(await remaining(app, '203.0.113.40')).toBe(299);
        expect(await remaining(app, '203.0.113.41')).toBe(298);
    });
});
