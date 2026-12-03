import { parseArgs } from 'node:util';
import pg from 'pg';
import { z } from 'zod';

class SeedError extends Error {}

const USAGE =
    'Uso: npm run seed:admin -- --email <correo> [--role admin|moderator] [--id <uuid> --username <usuario> --name <nombre>]';

const { values } = parseArgs({
    options: {
        email: { type: 'string' },
        role: { type: 'string', default: 'admin' },
        id: { type: 'string' },
        username: { type: 'string' },
        name: { type: 'string' },
    },
});

const args = z
    .object({
        email: z.email(),
        role: z.enum(['admin', 'moderator']),
        id: z.uuid().optional(),
        username: z.string().min(3).max(30).optional(),
        name: z.string().min(1).max(100).optional(),
    })
    .refine((a) => !a.id || a.username, {
        message: '--id necesita --username',
    })
    .safeParse({
        email: values.email?.trim(),
        role: values.role?.trim(),
        id: values.id?.trim(),
        username: values.username?.trim().replace(/^@/, ''),
        name: values.name?.trim(),
    });
if (!args.success) {
    fail(`${USAGE}\n${z.prettifyError(args.error)}`);
}
const { email, role, id, username, name } = args.data;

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

    if (id && username) {
        const { rows: owners } = await client.query<{ email: string }>(
            'SELECT email FROM public.users WHERE user_id = $1',
            [id]
        );
        const owner = owners[0]?.email;
        if (owner && owner.toLowerCase() !== email.toLowerCase()) {
            throw new SeedError(`El id ${id} ya pertenece a ${owner}`);
        }
        await client.query(
            `INSERT INTO public.users (user_id, full_name, username, email, email_confirmed_at)
             VALUES ($1, $2, $3, $4, now())
             ON CONFLICT (user_id) DO NOTHING`,
            [id, name ?? username, username, email]
        );
    }

    const { rows: users } = await client.query<{
        user_id: string;
        username: string;
    }>(
        'SELECT user_id, username FROM public.users WHERE lower(email) = lower($1)',
        [email]
    );
    const user = users[0];
    if (!user) {
        throw new SeedError(
            `No existe un usuario con el correo ${email} en Azure. Agrega --id (UID de Supabase) y --username para registrarlo`
        );
    }

    const { rows: roles } = await client.query<{ role: string }>(
        'SELECT role FROM public.user_roles WHERE user_id = $1 FOR UPDATE',
        [user.user_id]
    );
    const current = roles[0]?.role;
    if (current === role)
        throw new SeedError(`@${user.username} ya es ${role}`);

    if (current === 'admin') {
        const { rows: admins } = await client.query(
            `SELECT user_id FROM public.user_roles WHERE role = 'admin' FOR UPDATE`
        );
        if (admins.length <= 1) {
            throw new SeedError(
                `@${user.username} es el único admin; asigna otro admin antes de cambiarle el rol`
            );
        }
    }

    await client.query(
        `INSERT INTO public.user_roles (user_id, role) VALUES ($1, $2)
         ON CONFLICT (user_id) DO UPDATE SET role = EXCLUDED.role, granted_by = NULL, granted_at = now()`,
        [user.user_id, role]
    );
    await client.query('COMMIT');

    const from = current ? ` (antes ${current})` : '';
    process.stdout.write(
        `Rol ${role} asignado a @${user.username} (${user.user_id})${from}\n`
    );
} catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    const message =
        error instanceof SeedError
            ? error.message
            : (error as { constraint?: string }).constraint ===
                'users_username_key'
              ? `El username ${username} ya lo usa otra cuenta en Azure`
              : `No se pudo asignar el rol: ${(error as Error).message}`;
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
} finally {
    await client.end().catch(() => undefined);
}

function fail(message: string): never {
    process.stderr.write(`${message}\n`);
    process.exit(1);
}
