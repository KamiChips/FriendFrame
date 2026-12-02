import { Router } from 'express';
import type { Database } from '../../db/with-user.js';

interface ProfileRow {
    user_id: string;
    username: string;
    full_name: string;
    profile_pic: string | null;
}

export function meRouter({ db }: { db: Pick<Database, 'withUser'> }): Router {
    const router = Router();

    router.get('/me', async (req, res, next) => {
        const userId = req.user!.id;
        try {
            const profile = await db.withUser(userId, async (tx) => {
                const { rows } = await tx.query<ProfileRow>(
                    'SELECT user_id, username, full_name, profile_pic FROM public.users WHERE user_id = $1',
                    [userId]
                );
                return rows[0] ?? null;
            });

            if (!profile) {
                res.status(404).json({ error: 'NOT_FOUND' });
                return;
            }

            res.json({
                id: profile.user_id,
                username: profile.username,
                full_name: profile.full_name,
                avatar_url: profile.profile_pic,
                role: req.staffRole,
            });
        } catch (error) {
            next(error);
        }
    });

    return router;
}
