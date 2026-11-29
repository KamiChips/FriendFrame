import pg from 'pg';

/**
 * Pool de conexiones a Postgres (una sola instancia para toda la API).
 *
 * - DATABASE_URL trae sslmode=require en Azure: pg verifica el certificado del servidor.
 * - max 10: Postgres B1ms admite pocas conexiones, y app_user tiene límite de 20.
 * - connectionTimeoutMillis: si la base no responde (firewall, caída), falla rápido
 *   en lugar de dejar la petición colgada.
 */
export function createPool(databaseUrl: string): pg.Pool {
    const pool = new pg.Pool({
        connectionString: databaseUrl,
        max: 10,
        idleTimeoutMillis: 30_000,
        connectionTimeoutMillis: 5_000,
    });

    // Un error en una conexión inactiva no debe tumbar el proceso.
    pool.on('error', () => {
        // eslint-disable-next-line no-console -- todavía no hay logger (F0-10)
        console.error('Error en una conexión inactiva del pool de Postgres');
    });

    return pool;
}
