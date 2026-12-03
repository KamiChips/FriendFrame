import { readFileSync } from 'node:fs';
import pg from 'pg';

export type SyncedContent = 'post' | 'fragment' | 'comment' | 'message';
export type SyncedStatus = 'active' | 'suspended' | 'banned';

export type ModerationChange =
    | {
          kind: 'content';
          type: SyncedContent;
          id: string;
          hiddenAt: Date | null;
      }
    | {
          kind: 'account';
          userId: string;
          status: SyncedStatus;
          suspendedUntil: Date | null;
      };

export type SyncModeration = (change: ModerationChange) => Promise<boolean>;

export class ModerationSyncError extends Error {}

export const skipModerationSync: SyncModeration = async () => false;

const SET_CONTENT_SQL =
    'SELECT moderation.set_content_hidden($1, $2, $3) AS applied';
const SET_ACCOUNT_SQL =
    'SELECT moderation.set_account_status($1, $2::public.account_status, $3) AS applied';

export function createModerationSync(
    pool: Pick<pg.Pool, 'query'>
): SyncModeration {
    return async (change) => {
        const [sql, params] =
            change.kind === 'content'
                ? [SET_CONTENT_SQL, [change.type, change.id, change.hiddenAt]]
                : [
                      SET_ACCOUNT_SQL,
                      [change.userId, change.status, change.suspendedUntil],
                  ];
        try {
            const { rows } = await pool.query<{ applied: boolean }>(
                sql,
                params
            );
            return rows[0]?.applied === true;
        } catch (error) {
            throw new ModerationSyncError('SUPABASE_SYNC_FAILED', {
                cause: error,
            });
        }
    };
}

export function createModerationPool(
    databaseUrl: string,
    caPath: URL
): pg.Pool {
    const url = new URL(databaseUrl);
    for (const param of [...url.searchParams.keys()]) {
        if (param.startsWith('ssl')) url.searchParams.delete(param);
    }

    let ca: string;
    try {
        ca = readFileSync(caPath, 'utf8');
    } catch {
        throw new Error(
            'Falta certs/supabase-ca.crt: descárgalo de Supabase (Database → SSL Configuration)'
        );
    }

    const pool = new pg.Pool({
        connectionString: url.toString(),
        ssl: { ca, rejectUnauthorized: true },
        max: 2,
        idleTimeoutMillis: 30_000,
        connectionTimeoutMillis: 5_000,
        statement_timeout: 5_000,
        application_name: 'friendframe-moderation-sync',
    });
    pool.on('error', () => {
        // eslint-disable-next-line no-console
        console.error('Error en una conexión inactiva hacia Supabase');
    });
    return pool;
}
