import { Router, type RequestHandler } from 'express';
import type { RequireRole } from '../../middleware/require-role.js';
import metricsRouter from './metrics.js';

export interface AdminRouterDeps {
    authenticate: RequestHandler;
    checkAccountStatus: RequestHandler;
    requireRole: RequireRole;
}

export function adminRouter({
    authenticate,
    checkAccountStatus,
    requireRole,
}: AdminRouterDeps): Router {
    const router = Router();
    router.use(authenticate, checkAccountStatus, requireRole('moderator'));

    router.use(metricsRouter);

    return router;
}
