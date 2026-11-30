import express from 'express';
import { healthRouter, type HealthChecks } from './routes/health.js';
import metricRouter from './routes/admin/metrics.js'

export interface AppDeps {
    health?: HealthChecks;
}

// Crea la app de Express SIN arrancar el servidor.
// Separarlo de index.ts permite usar la app en los tests sin abrir un puerto,
// y recibir las dependencias (base, blob) permite probarla con dobles.
export function createApp(deps: AppDeps = {}) {
    const app = express();

    // No anunciar "X-Powered-By: Express": le da pistas a un atacante.
    app.disable('x-powered-by');

    if (deps.health) app.use('/health', healthRouter(deps.health));

    app.use(metricRouter);

    // Aquí se agregarán: helmet, CORS, límites y manejo de errores (F0-10),
    // y las rutas: /reports, /admin/...

    return app;
}
