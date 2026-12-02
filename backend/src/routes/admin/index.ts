import { Router, type RequestHandler } from 'express';
import type { Database } from '../../db/with-user.js';
import type { RequireRole } from '../../middleware/require-role.js';
import { meRouter } from './me.js';
import { adminReportsRouter } from './reports.js';
import metricsRouter from './metrics.js';

export interface AdminRouterDeps {
    authenticate: RequestHandler;
    checkAccountStatus: RequestHandler;
    requireRole: RequireRole;
    db: Database;
}

export function adminRouter({
    authenticate,
    checkAccountStatus,
    requireRole,
    db,
}: AdminRouterDeps): Router {
    const router = Router();
    router.use(authenticate, checkAccountStatus, requireRole('moderator'));

    router.use(meRouter({ db }));
    router.use(adminReportsRouter({ db }));
    router.use(metricsRouter);

    return router;
}
