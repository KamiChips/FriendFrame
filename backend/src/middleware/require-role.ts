import type { RequestHandler } from 'express';
import type { GetStaffRole, StaffRole } from '../db/staff-roles.js';

const RANK: Record<StaffRole, number> = { moderator: 1, admin: 2 };

export function createRequireRole(getStaffRole: GetStaffRole) {
    return (minimum: StaffRole): RequestHandler =>
        async (req, res, next) => {
            if (!req.user) {
                res.status(401).json({ error: 'UNAUTHORIZED' });
                return;
            }

            try {
                if (req.staffRole === undefined) {
                    req.staffRole = await getStaffRole(req.user.id);
                }
            } catch (error) {
                next(error);
                return;
            }

            if (!req.staffRole || RANK[req.staffRole] < RANK[minimum]) {
                res.status(403).json({ error: 'FORBIDDEN' });
                return;
            }
            next();
        };
}

export type RequireRole = ReturnType<typeof createRequireRole>;
