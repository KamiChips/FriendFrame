import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { Database, Queryable } from '../src/db/with-user.js';
import { reportsRouter } from '../src/routes/reports.js';

const ANA = 'a1a1a1a1-0000-4000-8000-0000000000a1';
const BETO = 'b2b2b2b2-0000-4000-8000-0000000000b2';
const AUTHOR = 'c3c3c3c3-0000-4000-8000-0000000000c3';

function fakeDatabase(): Database {
    const seen = new Set<string>();
    const tx = {
        query: async (sql: string, params: unknown[] = []) => {
            if (sql.includes('FROM posts')) {
                return { rows: [{ post_id: params[0], author_id: AUTHOR }] };
            }
            if (sql.includes('check_blocks_between')) {
                return { rows: [{ blocked: false }] };
            }
            if (sql.includes('INSERT INTO public.reports')) {
                const key = `${params[0]}:${params[1]}`;
                if (seen.has(key))
                    throw Object.assign(new Error('duplicate'), {
                        code: '23505',
                    });
                seen.add(key);
                return {
                    rows: [{ report_id: randomUUID(), status: 'pending' }],
                };
            }
            return { rows: [] };
        },
    } as Queryable;
    return {
        withUser: (_userId, fn) => fn(tx),
        withSystem: (fn) => fn(tx),
    };
}

function buildApp() {
    return createApp(
        {
            nodeEnv: 'test',
            verifyToken: async (token) => ({ id: token.split('.')[0] ?? '' }),
            getAccountStatus: async () => ({
                status: 'active',
                suspendedUntil: null,
            }),
        },
        (app, deps) => {
            app.use(
                reportsRouter({
                    ...deps,
                    db: fakeDatabase(),
                    saveEvidence: async () => 'reports/x',
                })
            );
        }
    );
}

const report = (userId: string, targetId = randomUUID()) =>
    ({
        userId,
        body: { target_id: targetId, target_type: 'post', reason: 'spam' },
    }) as const;

const send = (
    app: ReturnType<typeof buildApp>,
    { userId, body }: ReturnType<typeof report>
) =>
    request(app)
        .post('/reports')
        .set('Authorization', `Bearer ${userId}.e30.firma`)
        .send(body);

describe('límite de reportes por usuario', () => {
    it('10 reportes válidos → 201; el 11 → 429 con retry_after', async () => {
        const app = buildApp();
        for (let i = 0; i < 10; i++) {
            expect((await send(app, report(ANA))).status).toBe(201);
        }

        const res = await send(app, report(ANA));
        expect(res.status).toBe(429);
        expect(res.body.error).toBe('TOO_MANY_REPORTS');
        expect(res.body.retry_after).toBeGreaterThan(0);
        expect(res.body.retry_after).toBeLessThanOrEqual(3600);
    });

    it('otro usuario en la misma red no se ve afectado', async () => {
        const app = buildApp();
        for (let i = 0; i < 11; i++) await send(app, report(ANA));

        expect((await send(app, report(BETO))).status).toBe(201);
    });

    it('los duplicados también cuentan', async () => {
        const app = buildApp();
        const same = report(ANA);
        expect((await send(app, same)).status).toBe(201);
        for (let i = 0; i < 9; i++) {
            expect((await send(app, same)).status).toBe(409);
        }

        expect((await send(app, report(ANA))).status).toBe(429);
    });
});
