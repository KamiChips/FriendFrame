import type { Database } from './with-user.js';

export type StaffRole = 'moderator' | 'admin';

export type GetStaffRole = (userId: string) => Promise<StaffRole | null>;

// user_roles solo la puede leer app_system; se consulta en cada petición para que
// quitar un rol tenga efecto inmediato.
export function createStaffRoleLookup(
    db: Pick<Database, 'withSystem'>
): GetStaffRole {
    return (userId) =>
        db.withSystem(async (tx) => {
            const { rows } = await tx.query<{ role: StaffRole }>(
                'SELECT role FROM public.user_roles WHERE user_id = $1',
                [userId]
            );
            return rows[0]?.role ?? null;
        });
}
