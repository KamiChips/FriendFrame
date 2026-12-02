import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type Queryable } from '../src/db/with-user.js';
import { Report } from '../src/schemas/report-schema.js';

// Corre contra una base con las migraciones aplicadas (en CI, el Postgres del job check).
const url = process.env.TEST_DATABASE_URL;

const A = 'a1a1a1a1-0000-4000-8000-000000000001';
const B = 'b2b2b2b2-0000-4000-8000-000000000002';
const POST = 'c3c3c3c3-0000-4000-8000-000000000003';

describe.skipIf(!url)('withUser y withSystem (Postgres)', () => {
    // Una sola conexión: así se comprueba qué queda en ella al volver al pool
    const pool = new pg.Pool({ connectionString: url, max: 1 });
    const db = createDatabase(pool);

    async function cleanup() {
        await pool.query(
            'DELETE FROM public.reports WHERE reporter_id IN ($1, $2)',
            [A, B]
        );
        await pool.query('DELETE FROM public.users WHERE user_id IN ($1, $2)', [
            A,
            B,
        ]);
    }

    beforeAll(async () => {
        await cleanup();
        await pool.query(
            `INSERT INTO public.users (user_id, full_name, username, email) VALUES
             ($1, 'A', 'withuser_a', 'withuser_a@test.local'),
             ($2, 'B', 'withuser_b', 'withuser_b@test.local')`,
            [A, B]
        );
        await pool.query(
            `INSERT INTO public.reports (reporter_id, target_type, target_id, reason)
             VALUES ($1, 'post', $2, 'spam')`,
            [B, POST]
        );
    });

    afterAll(async () => {
        await cleanup();
        await pool.end();
    });

    const countReports = (tx: Queryable) =>
        tx
            .query<{ n: number }>(
                'SELECT count(*)::int AS n FROM public.reports WHERE target_id = $1',
                [POST]
            )
            .then(({ rows }) => rows[0]?.n);

    it('withUser(A) no ve el reporte privado de B', async () => {
        expect(await db.withUser(A, countReports)).toBe(0);
        expect(await db.withUser(B, countReports)).toBe(1);
    });

    it('withSystem ve todas las filas', async () => {
        expect(await db.withSystem(countReports)).toBe(1);
    });

    it('al volver al pool la conexión no conserva el usuario ni el rol', async () => {
        await db.withUser(A, async () => undefined);
        const { rows } = await pool.query<{
            role: string;
            claims: string | null;
        }>(
            "SELECT current_user AS role, current_setting('request.jwt.claims', true) AS claims"
        );
        expect(rows[0]?.role).not.toBe('authenticated');
        expect(rows[0]?.claims || null).toBeNull();
    });

    it('si la función falla, la transacción se revierte', async () => {
        await expect(
            db.withSystem(async (tx) => {
                await tx.query(
                    "UPDATE public.users SET full_name = 'cambiado' WHERE user_id = $1",
                    [A]
                );
                throw new Error('falla a propósito');
            })
        ).rejects.toThrow('falla a propósito');

        const { rows } = await pool.query<{ full_name: string }>(
            'SELECT full_name FROM public.users WHERE user_id = $1',
            [A]
        );
        expect(rows[0]?.full_name).toBe('A');
    });

    it('target_id = "1; DROP TABLE users" no pasa la validación ni ejecuta nada', async () => {
        const malicious = '1; DROP TABLE users';
        const parsed = Report.safeParse({
            target_id: malicious,
            target_type: 'post',
            reason: 'spam',
        });
        expect(parsed.success).toBe(false);

        const echoed = await db.withUser(A, async (tx) => {
            const { rows } = await tx.query<{ value: string }>(
                'SELECT $1::text AS value',
                [malicious]
            );
            return rows[0]?.value;
        });
        expect(echoed).toBe(malicious);

        const { rows } = await pool.query<{ exists: boolean }>(
            "SELECT to_regclass('public.users') IS NOT NULL AS exists"
        );
        expect(rows[0]?.exists).toBe(true);
    });

    it('rechaza un userId que no es UUID antes de tocar la base', () => {
        expect(() =>
            db.withUser("x' OR 1=1 --", async () => undefined)
        ).toThrow();
    });
});
