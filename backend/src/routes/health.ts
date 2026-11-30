import { Router } from 'express';

/** Una verificación: resuelve si el servicio responde, lanza error si no. */
export type HealthCheck = () => Promise<unknown>;

export interface HealthChecks {
    db: HealthCheck;
    blob: HealthCheck;
}

const TIMEOUT_MS = 3_000;

async function run(check: HealthCheck): Promise<'ok' | 'error'> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), TIMEOUT_MS);
    });
    try {
        await Promise.race([check(), timeout]);
        return 'ok';
    } catch {
        // Sin detalles: el error real podría revelar hosts, usuarios o versiones.
        return 'error';
    } finally {
        clearTimeout(timer);
    }
}

/**
 * GET /health (F0-11): 200 si la base y el Blob responden, 503 si alguno falla.
 * Sin autenticación y sin datos sensibles: solo "ok" o "error" por servicio.
 */
export function healthRouter(checks: HealthChecks): Router {
    const router = Router();

    router.get('/', async (_req, res) => {
        const [db, blob] = await Promise.all([
            run(checks.db),
            run(checks.blob),
        ]);
        const healthy = db === 'ok' && blob === 'ok';
        res.set('Cache-Control', 'no-store')
            .status(healthy ? 200 : 503)
            .json({ status: healthy ? 'ok' : 'error', db, blob });
    });

    return router;
}
