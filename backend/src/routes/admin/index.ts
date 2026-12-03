import { Router, type RequestHandler } from 'express';
import type { Database } from '../../db/with-user.js';
import type { RequireRole } from '../../middleware/require-role.js';
import type { EvidenceReader } from '../../services/evidence-reader.js';
import type { SyncModeration } from '../../services/moderation-sync.js';
import { auditRouter } from './audit.js';
import { meRouter } from './me.js';
import { reportActionsRouter } from './report-actions.js';
import { reportDetailRouter } from './report-detail.js';
import { adminReportsRouter } from './reports.js';
import { rolesRouter } from './roles.js';
import { adminUsersRouter } from './users.js';
import { metricsRouter } from './metrics.js';

export interface AdminRouterDeps {
    authenticate: RequestHandler;
    checkAccountStatus: RequestHandler;
    requireRole: RequireRole;
    db: Database;
    evidence?: EvidenceReader;
    syncModeration?: SyncModeration;
}

export function adminRouter({
    authenticate,
    checkAccountStatus,
    requireRole,
    db,
    evidence,
    syncModeration,
}: AdminRouterDeps): Router {
    const router = Router();
    router.use(authenticate, checkAccountStatus, requireRole('moderator'));

    router.use(meRouter({ db }));
    router.use(adminReportsRouter({ db }));
    router.use(reportDetailRouter({ db, evidence }));
    router.use(reportActionsRouter({ db, syncModeration }));
    router.use(adminUsersRouter({ db, evidence, syncModeration }));
    router.use(metricsRouter({ db }));
    router.use(auditRouter({ db, requireRole }));
    router.use(rolesRouter({ db, requireRole }));

    return router;
}
