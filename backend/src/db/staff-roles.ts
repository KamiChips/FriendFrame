import type pg from 'pg';

export type StaffRole = 'moderator' | 'admin';

export type GetStaffRole = (userId: string) => Promise<StaffRole | null>;

// user_roles solo la puede leer app_system; se consulta en cada petición para que
// quitar un rol tenga efecto inmediato.
export function createStaffRoleLookup(pool: pg.Pool): GetStaffRole {
    return async (userId) => {
        const client = await pool.connect();
        try {
            await client.query('BEGIN READ ONLY');
            await client.query('SET LOCAL ROLE app_system');
            const { rows } = await client.query<{ role: StaffRole }>(
                'SELECT role FROM public.user_roles WHERE user_id = $1',
                [userId]
            );
            await client.query('COMMIT');
            return rows[0]?.role ?? null;
        } catch (error) {
            await client.query('ROLLBACK').catch(() => undefined);
            throw error;
        } finally {
            client.release();
        }
    };
}
