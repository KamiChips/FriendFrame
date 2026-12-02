import type pg from 'pg';

export interface AccountStatus {
    status: 'active' | 'suspended' | 'banned';
    suspendedUntil: Date | null;
}

export type GetAccountStatus = (
    userId: string
) => Promise<AccountStatus | null>;

// Una suspensión vencida se levanta aquí mismo, en la misma transacción que la consulta.
export function createAccountStatusLookup(pool: pg.Pool): GetAccountStatus {
    return async (userId) => {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            await client.query('SET LOCAL ROLE app_system');
            await client.query(
                `UPDATE public.users
                 SET account_status = 'active', suspended_until = NULL
                 WHERE user_id = $1 AND account_status = 'suspended' AND suspended_until <= now()`,
                [userId]
            );
            const { rows } = await client.query<{
                account_status: AccountStatus['status'];
                suspended_until: Date | null;
            }>(
                'SELECT account_status, suspended_until FROM public.users WHERE user_id = $1',
                [userId]
            );
            await client.query('COMMIT');

            const row = rows[0];
            return row
                ? {
                      status: row.account_status,
                      suspendedUntil: row.suspended_until,
                  }
                : null;
        } catch (error) {
            await client.query('ROLLBACK').catch(() => undefined);
            throw error;
        } finally {
            client.release();
        }
    };
}
