import { Router, type RequestHandler } from 'express';

export function meRouter({
    authenticate,
    checkAccountStatus,
}: {
    authenticate: RequestHandler;
    checkAccountStatus: RequestHandler;
}): Router {
    const router = Router();

    router.get('/me/status', authenticate, checkAccountStatus, (_req, res) => {
        res.set('Cache-Control', 'no-store').json({ status: 'active' });
    });

    return router;
}
