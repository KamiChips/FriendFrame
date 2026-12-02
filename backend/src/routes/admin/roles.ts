import { Router, type Response } from 'express';
import { z } from 'zod';
import type { StaffRole } from '../../db/staff-roles.js';
import type { Database, Queryable } from '../../db/with-user.js';
import { HttpError, REPORT_TARGETS } from '../../helpers/resolve-target.js';
import type { RequireRole } from '../../middleware/require-role.js';
import { logModerationAction } from '../../services/moderation-log.js';

const userIdSchema = z.uuid();
const grantBody = z.strictObject({
    user_id: z.uuid(),
    role: z.enum(['moderator', 'admin']),
});

const LOCK_ADMINS_SQL = `
    SELECT user_id FROM public.user_roles WHERE role = 'admin' FOR UPDATE`;

const TARGET_SQL = `
    SELECT u.account_status, r.role
    FROM public.users u
    LEFT JOIN public.user_roles r ON r.user_id = u.user_id
    WHERE u.user_id = $1`;

const UPSERT_ROLE_SQL = `
    INSERT INTO public.user_roles (user_id, role, granted_by)
    VALUES ($1, $2, $3)
    ON CONFLICT (user_id) DO UPDATE
        SET role = EXCLUDED.role, granted_by = EXCLUDED.granted_by, granted_at = now()`;

const DELETE_ROLE_SQL = 'DELETE FROM public.user_roles WHERE user_id = $1';

async function adminIds(tx: Queryable) {
    const { rows } = await tx.query<{ user_id: string }>(LOCK_ADMINS_SQL);
    return rows.map((row) => row.user_id);
}

async function target(tx: Queryable, userId: string) {
    const { rows } = await tx.query<{
        account_status: string;
        role: StaffRole | null;
    }>(TARGET_SQL, [userId]);
    return rows[0] ?? null;
}

function sendHttpError(res: Response, error: unknown) {
    if (!(error instanceof HttpError)) return false;
    res.status(error.status).json({ error: error.code });
    return true;
}

export function rolesRouter({
    db,
    requireRole,
}: {
    db: Pick<Database, 'withSystem'>;
    requireRole: RequireRole;
}): Router {
    const router = Router();

    router.post('/roles', requireRole('admin'), async (req, res, next) => {
        const body = grantBody.safeParse(req.body);
        if (!body.success) {
            res.status(400).json({ error: 'VALIDATION_ERROR' });
            return;
        }
        const actorId = req.user!.id;
        const { user_id: userId, role } = body.data;

        try {
            await db.withSystem(async (tx) => {
                if (userId === actorId) {
                    throw new HttpError(400, 'CANNOT_CHANGE_OWN_ROLE');
                }
                const admins = await adminIds(tx);
                const user = await target(tx, userId);
                if (!user) throw new HttpError(404, 'NOT_FOUND');
                if (user.account_status !== 'active') {
                    throw new HttpError(409, 'ACCOUNT_SANCTIONED');
                }
                if (user.role === role) {
                    throw new HttpError(409, 'ALREADY_HAS_ROLE');
                }
                if (user.role === 'admin' && admins.length <= 1) {
                    throw new HttpError(400, 'LAST_ADMIN');
                }

                await tx.query(UPSERT_ROLE_SQL, [userId, role, actorId]);
                await logModerationAction(tx, {
                    moderatorId: actorId,
                    action: 'grant_role',
                    targetType: REPORT_TARGETS.profile,
                    targetId: userId,
                    role,
                });
            });

            res.status(201).json({ user_id: userId, role });
        } catch (error) {
            if (!sendHttpError(res, error)) next(error);
        }
    });

    router.delete(
        '/roles/:userId',
        requireRole('admin'),
        async (req, res, next) => {
            const userId = userIdSchema.safeParse(req.params.userId);
            if (!userId.success) {
                res.status(400).json({ error: 'VALIDATION_ERROR' });
                return;
            }
            const actorId = req.user!.id;

            try {
                await db.withSystem(async (tx) => {
                    if (userId.data === actorId) {
                        throw new HttpError(400, 'CANNOT_REMOVE_OWN_ROLE');
                    }
                    const admins = await adminIds(tx);
                    const user = await target(tx, userId.data);
                    if (!user?.role) throw new HttpError(404, 'NOT_A_MEMBER');
                    if (user.role === 'admin' && admins.length <= 1) {
                        throw new HttpError(400, 'LAST_ADMIN');
                    }

                    await tx.query(DELETE_ROLE_SQL, [userId.data]);
                    await logModerationAction(tx, {
                        moderatorId: actorId,
                        action: 'revoke_role',
                        targetType: REPORT_TARGETS.profile,
                        targetId: userId.data,
                        role: user.role,
                    });
                });

                res.status(204).end();
            } catch (error) {
                if (!sendHttpError(res, error)) next(error);
            }
        }
    );

    return router;
}
