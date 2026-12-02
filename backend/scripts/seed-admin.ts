// Crea el primer admin. Solo corre con la conexión de ffadmin; no existe una ruta HTTP equivalente.
import { parseArgs } from 'node:util';
import pg from 'pg';
import { z } from 'zod';

class SeedError extends Error {}

const { values } = parseArgs({ options: { email: { type: 'string' } } });
const email = z.email().safeParse(values.email?.trim());
if (!email.success) {
    fail('Uso: npm run seed:admin -- --email <correo>');
}

const databaseUrl = process.env.MIGRATION_DATABASE_URL;
if (!databaseUrl) {
    fail(
        'Falta MIGRATION_DATABASE_URL (en Azure usa ./scripts/seed-admin.ps1)'
    );
}

const client = new pg.Client({ connectionString: databaseUrl });

try {
    await client.connect();
    await client.query('BEGIN');

    const { rows: users } = await client.query<{
        user_id: string;
        username: string;
    }>(
        'SELECT user_id, username FROM public.users WHERE lower(email) = lower($1)',
        [email.data]
    );
    const user = users[0];
    if (!user)
        throw new SeedError(`No existe un usuario con el correo ${email.data}`);

    const { rows: roles } = await client.query<{ role: string }>(
        'SELECT role FROM public.user_roles WHERE user_id = $1 FOR UPDATE',
        [user.user_id]
    );
    const current = roles[0]?.role;
    if (current === 'admin')
        throw new SeedError(`@${user.username} ya es admin`);

    await client.query(
        `INSERT INTO public.user_roles (user_id, role) VALUES ($1, 'admin')
         ON CONFLICT (user_id) DO UPDATE SET role = 'admin', granted_by = NULL, granted_at = now()`,
        [user.user_id]
    );
    await client.query('COMMIT');

    const from = current ? ` (antes ${current})` : '';
    process.stdout.write(
        `Admin asignado a @${user.username} (${user.user_id})${from}\n`
    );
} catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    process.stderr.write(
        error instanceof SeedError
            ? `${error.message}\n`
            : `No se pudo asignar el rol: ${(error as Error).message}\n`
    );
    process.exitCode = 1;
} finally {
    await client.end().catch(() => undefined);
}

function fail(message: string): never {
    process.stderr.write(`${message}\n`);
    process.exit(1);
}
