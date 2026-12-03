import { randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import pg from 'pg';
import { z } from 'zod';
import { CONTAINERS, createBlobClient } from '../src/services/blob.js';
import {
    ACCOUNT_PROFILES,
    EXTRA_USERS,
    HISTORY,
    LIVE_CASE,
    PENDING,
    POSTS,
    type DemoUser,
    type HistoryReport,
} from './demo/data.js';
import { demoImage } from './demo/png.js';

class SeedError extends Error {}

const account = z.strictObject({
    id: z.uuid(),
    email: z.email().refine((email) => /demo/i.test(email), {
        message: 'usa solo cuentas de demo: el correo debe contener "demo"',
    }),
});
const accountsSchema = z.strictObject({
    moderator: account,
    reporter: account,
    author: account,
});

const { values } = parseArgs({ options: { accounts: { type: 'string' } } });
if (!values.accounts)
    fail('Uso: npm run seed:demo -- --accounts <archivo.json>');

const migrationUrl = process.env.MIGRATION_DATABASE_URL;
const appUrl = process.env.DATABASE_URL;
const blobConnection = process.env.BLOB_CONNECTION_STRING;
if (!migrationUrl || !appUrl || !blobConnection) {
    fail(
        'Faltan MIGRATION_DATABASE_URL, DATABASE_URL o BLOB_CONNECTION_STRING (en Azure usa ./scripts/seed-demo.ps1)'
    );
}

const parsed = accountsSchema.safeParse(
    JSON.parse(await readFile(values.accounts, 'utf8'))
);
if (!parsed.success) {
    fail(
        `Cuentas inválidas: ${parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`
    );
}
const accounts = parsed.data;
if (new Set(Object.values(accounts).map(({ id }) => id)).size !== 3) {
    fail('Las tres cuentas de demo deben ser distintas');
}

process.env.JWT_SECRET ??= randomBytes(32).toString('base64url');
process.env.CORS_ORIGINS ??= 'http://localhost';
const { createPool } = await import('../src/db/pool.js');
const { setDatabase } = await import('../src/db/with-user.js');
const { saveEvidence } = await import('../src/services/evidence.js');
const { REPORT_TARGETS } = await import('../src/helpers/resolve-target.js');

const blob = createBlobClient(blobConnection);
const media = blob.getContainerClient(CONTAINERS.media);
const admin = new pg.Client({ connectionString: migrationUrl });
const appPool = createPool(appUrl);
setDatabase(appPool);

const accountUsers: DemoUser[] = (
    ['moderator', 'reporter', 'author'] as const
).map((role) => ({
    id: accounts[role].id,
    email: accounts[role].email,
    ...ACCOUNT_PROFILES[role],
}));
const moderatorId = accounts.moderator.id;
const reporterId = accounts.reporter.id;
const authorId = accounts.author.id;
const mediaPath = (postId: string) => `demo/${postId}.png`;

async function upload(postId: string, variant: number) {
    await media
        .getBlockBlobClient(mediaPath(postId))
        .uploadData(demoImage(variant), {
            blobHTTPHeaders: { blobContentType: 'image/png' },
        });
}

async function assertDemoAccounts() {
    const { rows } = await admin.query<{ user_id: string; email: string }>(
        'SELECT user_id, email FROM public.users WHERE user_id = ANY($1::uuid[])',
        [accountUsers.map(({ id }) => id)]
    );
    for (const row of rows) {
        const expected = accountUsers.find(({ id }) => id === row.user_id)!;
        if (row.email.toLowerCase() !== expected.email.toLowerCase()) {
            throw new SeedError(
                `El id ${row.user_id} ya pertenece a otra cuenta en Azure. Usa el id de la cuenta de demo.`
            );
        }
    }
}

async function upsertUser(user: DemoUser) {
    await admin.query(
        `INSERT INTO public.users (user_id, full_name, username, email, email_confirmed_at, account_status, suspended_until)
         VALUES ($1, $2, $3, $4, now(), $5,
                 CASE WHEN $6::int IS NULL THEN NULL ELSE now() + make_interval(days => $6::int) END)
         ON CONFLICT (user_id) DO UPDATE
            SET full_name = EXCLUDED.full_name, username = EXCLUDED.username, email = EXCLUDED.email,
                account_status = EXCLUDED.account_status, suspended_until = EXCLUDED.suspended_until`,
        [
            user.id,
            user.fullName,
            user.username,
            user.email,
            user.banned
                ? 'banned'
                : user.suspendedDays
                  ? 'suspended'
                  : 'active',
            user.suspendedDays ?? null,
        ]
    );
}

const authorOf = ({ target }: HistoryReport) =>
    target.type === 'profile'
        ? target.id
        : POSTS.find((post) => post.id === target.id)!.authorId;

async function insertAction(
    report: HistoryReport,
    action: string,
    minutesAfter: number,
    extra: { notes?: string; suspendDays?: number } = {}
) {
    const sanction = ['warn', 'suspend', 'ban'].includes(action);
    await admin.query(
        `INSERT INTO public.moderation_actions
            (moderator_id, action, target_type, target_id, report_id, notes, suspend_until, created_at)
         VALUES ($1, $2, $3, $4, $5, $6,
                 CASE WHEN $7::int IS NULL THEN NULL
                      ELSE now() - make_interval(days => $8::int) + make_interval(days => $7::int) END,
                 now() - make_interval(days => $8::int) + make_interval(mins => $9::int))`,
        [
            moderatorId,
            action,
            sanction ? 'profile' : report.target.type,
            sanction ? authorOf(report) : report.target.id,
            report.id,
            extra.notes ?? null,
            extra.suspendDays ?? null,
            report.daysAgo,
            minutesAfter,
        ]
    );
}

async function seedHistory() {
    let created = 0;
    for (const report of HISTORY) {
        const status =
            report.outcome.action === 'dismiss' ? 'dismissed' : 'resolved';
        const { rowCount } = await admin.query(
            `INSERT INTO public.reports
                (report_id, reporter_id, target_type, target_id, reason, details, status, assigned_to, created_at, resolved_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8,
                     now() - make_interval(days => $9::int) - interval '3 hours',
                     now() - make_interval(days => $9::int) + interval '10 minutes')
             ON CONFLICT (report_id) DO NOTHING`,
            [
                report.id,
                report.reporterId,
                report.target.type,
                report.target.id,
                report.reason,
                report.details ?? null,
                status,
                moderatorId,
                report.daysAgo,
            ]
        );
        if (!rowCount) continue;
        created++;
        await insertAction(report, 'claim', 0);
        await insertAction(report, 'view_evidence', 2);
        await insertAction(report, report.outcome.action, 10, {
            notes: report.outcome.notes,
            suspendDays:
                report.outcome.action === 'suspend'
                    ? report.outcome.days
                    : undefined,
        });
    }
    return created;
}

async function seedPending() {
    for (const report of PENDING) {
        await admin.query(
            `INSERT INTO public.reports
                (report_id, reporter_id, target_type, target_id, reason, details, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, now() - make_interval(hours => $7::int))
             ON CONFLICT (report_id) DO UPDATE
                SET status = 'pending', assigned_to = NULL, resolved_at = NULL, created_at = EXCLUDED.created_at`,
            [
                report.id,
                report.reporterId,
                report.target.type,
                report.target.id,
                report.reason,
                report.details ?? null,
                report.hoursAgo,
            ]
        );
    }
}

async function prepareLiveCase() {
    await admin.query(
        `DELETE FROM public.reports r
         WHERE r.reporter_id = $1 AND r.target_author_id = $2 AND r.status = 'pending'
           AND NOT EXISTS (SELECT 1 FROM public.moderation_actions a WHERE a.report_id = r.report_id)`,
        [reporterId, authorId]
    );

    const postId = randomUUID();
    const reportId = randomUUID();
    await upload(postId, 4);
    await admin.query(
        `INSERT INTO public.posts (post_id, author_id, account_owner_id, media, description, created_at)
         VALUES ($1, $2, $2, $3, $4, now() - interval '40 minutes')`,
        [postId, authorId, mediaPath(postId), LIVE_CASE.description]
    );
    await admin.query(
        `INSERT INTO public.reports (report_id, reporter_id, target_type, target_id, reason, details, created_at)
         VALUES ($1, $2, 'post', $3, $4, $5, now() - interval '25 minutes')`,
        [reportId, reporterId, postId, LIVE_CASE.reason, LIVE_CASE.details]
    );

    try {
        const evidencePath = await saveEvidence(
            reporterId,
            reportId,
            { contentType: REPORT_TARGETS.post, targetId: postId },
            blob
        );
        await admin.query(
            'UPDATE public.reports SET evidence_path = $1 WHERE report_id = $2',
            [evidencePath, reportId]
        );
    } catch (error) {
        await admin.query('DELETE FROM public.reports WHERE report_id = $1', [
            reportId,
        ]);
        await admin.query('DELETE FROM public.posts WHERE post_id = $1', [
            postId,
        ]);
        throw error;
    }

    await admin.query('DELETE FROM public.posts WHERE post_id = $1', [postId]);
    return reportId;
}

try {
    await admin.connect();
    await assertDemoAccounts();

    await Promise.all(POSTS.map((post, index) => upload(post.id, index)));

    await admin.query('BEGIN');
    for (const user of [...accountUsers, ...EXTRA_USERS])
        await upsertUser(user);
    await admin.query(
        `INSERT INTO public.user_roles (user_id, role) VALUES ($1, 'admin')
         ON CONFLICT (user_id) DO UPDATE SET role = 'admin'`,
        [moderatorId]
    );
    await admin.query(
        'DELETE FROM public.user_roles WHERE user_id = ANY($1::uuid[])',
        [[reporterId, authorId, ...EXTRA_USERS.map(({ id }) => id)]]
    );
    for (const post of POSTS) {
        await admin.query(
            `INSERT INTO public.posts (post_id, author_id, account_owner_id, media, description, hidden_at)
             VALUES ($1, $2, $2, $3, $4, CASE WHEN $5 THEN now() END)
             ON CONFLICT (post_id) DO UPDATE
                SET description = EXCLUDED.description, media = EXCLUDED.media, hidden_at = EXCLUDED.hidden_at`,
            [
                post.id,
                post.authorId,
                mediaPath(post.id),
                post.description,
                post.hidden ?? false,
            ]
        );
    }
    const created = await seedHistory();
    await seedPending();
    await admin.query('COMMIT');

    const liveReport = await prepareLiveCase();

    process.stdout.write(
        [
            'Datos de demo listos.',
            `  Cuentas: @${ACCOUNT_PROFILES.moderator.username} (admin), @${ACCOUNT_PROFILES.reporter.username} y @${ACCOUNT_PROFILES.author.username}, activas`,
            `  Historial: ${HISTORY.length} reportes cerrados (${created} nuevos en esta corrida)`,
            `  Cola: ${PENDING.length + 1} reportes pendientes`,
            `  Caso en vivo: /reports/${liveReport}`,
            '',
        ].join('\n')
    );
} catch (error) {
    await admin.query('ROLLBACK').catch(() => undefined);
    const message = error instanceof SeedError ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
} finally {
    await admin.end().catch(() => undefined);
    await appPool.end().catch(() => undefined);
}

function fail(message: string): never {
    process.stderr.write(`${message}\n`);
    process.exit(1);
}
