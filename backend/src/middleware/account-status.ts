import type { RequestHandler } from 'express';
import type { GetAccountStatus } from '../db/account-status.js';

// Va después de authenticate. El estado se consulta en cada petición, así que una sanción
// aplica desde la siguiente llamada del usuario.
export function checkAccountStatus(
    getAccountStatus: GetAccountStatus | undefined
): RequestHandler {
    return async (req, res, next) => {
        if (!getAccountStatus) {
            res.status(503).json({ error: 'ACCOUNT_STATUS_UNAVAILABLE' });
            return;
        }
        if (!req.user) {
            res.status(401).json({ error: 'UNAUTHORIZED' });
            return;
        }

        let account;
        try {
            account = await getAccountStatus(req.user.id);
        } catch (error) {
            next(error);
            return;
        }

        if (account?.status === 'banned') {
            res.status(403).json({ error: 'ACCOUNT_BANNED' });
            return;
        }
        if (account?.status === 'suspended') {
            res.status(403).json({
                error: 'ACCOUNT_SUSPENDED',
                until: account.suspendedUntil?.toISOString() ?? null,
            });
            return;
        }
        next();
    };
}
