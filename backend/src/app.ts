import { randomUUID } from 'node:crypto';
import cors from 'cors';
import express, { type Express, type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import type { GetAccountStatus } from './db/account-status.js';
import type { GetStaffRole } from './db/staff-roles.js';
import type { Database } from './db/with-user.js';
import type { EvidenceReader } from './services/evidence-reader.js';
import type { SyncModeration } from './services/moderation-sync.js';
import { checkAccountStatus } from './middleware/account-status.js';
import { authenticate, type VerifyToken } from './middleware/authenticate.js';
import { errorHandler } from './middleware/errorHandler.js';
import {
    createRequireRole,
    type RequireRole,
} from './middleware/require-role.js';
import { adminRouter } from './routes/admin/index.js';
import { healthRouter, type HealthChecks } from './routes/health.js';
import { meRouter } from './routes/me.js';

export interface AppConfig {
    nodeEnv?: 'development' | 'test' | 'production';
    corsOrigins?: string[];
    trustProxyHops?: number;
    health?: HealthChecks;
    verifyToken?: VerifyToken;
    getStaffRole?: GetStaffRole;
    getAccountStatus?: GetAccountStatus;
    db?: Database;
    evidence?: EvidenceReader;
    syncModeration?: SyncModeration;
}

export interface RouteDeps {
    authenticate: RequestHandler;
    checkAccountStatus: RequestHandler;
    requireRole: RequireRole;
}

const noStaffRole: GetStaffRole = async () => null;

const notConfigured = async (): Promise<never> => {
    throw new Error('DATABASE_NOT_CONFIGURED');
};
const noDatabase: Database = {
    withUser: notConfigured,
    withSystem: notConfigured,
};

export type AppDeps = AppConfig;

const LOCALHOST = /^http:\/\/localhost(:\d+)?$/;

// Crea la app de Express SIN arrancar el servidor.
// Separarlo de index.ts permite usar la app en los tests sin abrir un puerto,
// y recibir las dependencias (base, blob) permite probarla con dobles.
export function createApp(
    config: AppConfig = {},
    registerRoutes?: (app: Express, deps: RouteDeps) => void
) {
    // Si no se indica, se asume producción (lo más restrictivo).
    const nodeEnv = config.nodeEnv ?? 'production';
    const allowedOrigins = new Set(config.corsOrigins);

    const app = express();

    // No anunciar "X-Powered-By: Express": le da pistas a un atacante.
    app.disable('x-powered-by');
    app.set(
        'trust proxy',
        config.trustProxyHops ?? (nodeEnv === 'production' ? 1 : 0)
    );

    // Logs: solo id, método, ruta (sin query) y status. Nunca headers ni body.
    app.use(
        pinoHttp({
            level: nodeEnv === 'test' ? 'silent' : 'info',
            genReqId: () => randomUUID(),
            serializers: {
                req: (req: { id: unknown; method: string; url: string }) => ({
                    id: req.id,
                    method: req.method,
                    url: req.url.split('?')[0],
                }),
                res: (res: { statusCode: number }) => ({
                    statusCode: res.statusCode,
                }),
            },
        })
    );

    app.use(helmet());

    // Lista blanca: el panel y, fuera de producción, localhost.
    app.use(
        cors({
            origin(origin, callback) {
                if (!origin) {
                    // Sin Origin no es un navegador (app móvil, curl, tests).
                    callback(null, true);
                } else {
                    // false = sin headers CORS, el navegador bloquea la petición.
                    callback(
                        null,
                        allowedOrigins.has(origin) ||
                            (nodeEnv !== 'production' && LOCALHOST.test(origin))
                    );
                }
            },
        })
    );

    // 300 peticiones por IP cada 15 minutos.
    app.use(
        rateLimit({
            windowMs: 15 * 60 * 1000,
            limit: 300,
            message: { error: 'TOO_MANY_REQUESTS' },
        })
    );

    // Máximo 100 KB de JSON por petición.
    app.use(express.json({ limit: '100kb' }));

    if (config.health) app.use('/health', healthRouter(config.health));

    const deps: RouteDeps = {
        authenticate: authenticate(config.verifyToken),
        checkAccountStatus: checkAccountStatus(config.getAccountStatus),
        requireRole: createRequireRole(config.getStaffRole ?? noStaffRole),
    };

    app.use(
        '/admin',
        adminRouter({
            ...deps,
            db: config.db ?? noDatabase,
            evidence: config.evidence,
            syncModeration: config.syncModeration,
        })
    );

    app.use(meRouter(deps));

    // Aquí se agregarán las demás rutas: /reports, ...
    registerRoutes?.(app, deps);

    // Siempre al final: las rutas nuevas van antes de esta línea.
    app.use(errorHandler);

    return app;
}
