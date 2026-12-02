import type pg from 'pg';
import { z } from 'zod';

export interface Queryable {
    query<T = unknown>(
        text: string,
        params?: unknown[]
    ): Promise<{ rows: T[] }>;
}

export interface Database {
    // Consultas como el usuario: aplican las policies de RLS de authenticated
    withUser<T>(userId: string, fn: (tx: Queryable) => Promise<T>): Promise<T>;
    // Operaciones del backend (moderación, roles, estado de cuenta). Solo desde rutas
    // que ya verificaron sesión y rol.
    withSystem<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
}

const userIdSchema = z.uuid();

export function createDatabase(pool: pg.Pool): Database {
    // SET LOCAL y set_config(..., true) solo duran la transacción: al volver al pool
    // la conexión no conserva el rol ni los claims.
    async function transaction<T>(
        setup: (client: pg.PoolClient) => Promise<unknown>,
        fn: (tx: Queryable) => Promise<T>
    ): Promise<T> {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            await setup(client);
            const result = await fn(client as unknown as Queryable);
            await client.query('COMMIT');
            client.release();
            return result;
        } catch (error) {
            const rolledBack = await client
                .query('ROLLBACK')
                .then(() => true)
                .catch(() => false);
            // Si ni el ROLLBACK funcionó, la conexión se descarta en vez de reutilizarse
            client.release(!rolledBack);
            throw error;
        }
    }

    return {
        withUser(userId, fn) {
            const sub = userIdSchema.parse(userId);
            return transaction(async (client) => {
                await client.query('SET LOCAL ROLE authenticated');
                await client.query(
                    "SELECT set_config('request.jwt.claims', $1, true)",
                    [JSON.stringify({ sub, role: 'authenticated' })]
                );
            }, fn);
        },
        withSystem(fn) {
            return transaction(
                (client) => client.query('SET LOCAL ROLE app_system'),
                fn
            );
        },
    };
}

let database: Database | undefined;

// index.ts la llama una vez al arrancar con el pool de la API
export function setDatabase(pool: pg.Pool): Database {
    database = createDatabase(pool);
    return database;
}

function current(): Database {
    if (!database) throw new Error('DATABASE_NOT_INITIALIZED');
    return database;
}

export function withUser<T>(
    userId: string,
    fn: (tx: Queryable) => Promise<T>
): Promise<T> {
    return current().withUser(userId, fn);
}

export function withSystem<T>(fn: (tx: Queryable) => Promise<T>): Promise<T> {
    return current().withSystem(fn);
}
