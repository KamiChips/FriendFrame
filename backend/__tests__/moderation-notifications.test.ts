import { randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createDatabase } from '../src/db/with-user.js';

const MOD = 'd1d1d1d1-0000-4000-8000-0000000000d1';
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('notificaciones de moderación (Postgres)', () => {
    const pool = new pg.Pool({ connectionString: url, max: 3 });
    const db = createDatabase(pool);
    const app = createApp({
        nodeEnv: 'test',
        db,
        verifyToken: async (token) => ({ id: token.split('.')[0] ?? '' }),
        getStaffRole: async (userId) => (userId === MOD ? 'moderator' : null),
        getAccountStatus: async () => ({
            status: 'active',
            suspendedUntil: null,
        }),
    });
    const as = (userId: string) => ({
        Authorization: `Bearer ${userId}.e30.firma`,
    });

    const author = randomUUID();
    const reporter = randomUUID();
    const reporter2 = randomUUID();
    const post = randomUUID();
    const fragment = randomUUID();

    const report = async (
        reporterId: string,
        type: string,
        targetId: string,
        status = 'in_review'
    ) => {
        const { rows } = await pool.query<{ report_id: string }>(
            `INSERT INTO public.reports (reporter_id, target_type, target_id, reason, status, assigned_to)
             VALUES ($1, $2, $3, 'spam', $4, $5)
             RETURNING report_id`,
            [
                reporterId,
                type,
                targetId,
                status,
                status === 'in_review' ? MOD : null,
            ]
        );
        return rows[0]!.report_id;
    };

    const notificationsOf = (userId: string) =>
        db.withUser(userId, async (tx) => {
            const { rows } = await tx.query(
                `SELECT * FROM public.notifications
                 WHERE user_id = $1 AND type::text IN ('moderation', 'report_reviewed')
                 ORDER BY created_at`,
                [userId]
            );
            return rows;
        });

    beforeAll(async () => {
        await pool.query(
            `INSERT INTO public.users (user_id, full_name, username, email)
             VALUES ($1, 'Mod', 'notif_mod', 'notif_mod@test.local')
             ON CONFLICT (user_id) DO NOTHING`,
            [MOD]
        );
        for (const id of [author, reporter, reporter2]) {
            await pool.query(
                `INSERT INTO public.users (user_id, full_name, username, email)
                 VALUES ($1, 'Notif', $2, $3)`,
                [id, `notif_${id.slice(0, 8)}`, `${id}@test.local`]
            );
        }
        await pool.query(
            `INSERT INTO public.posts (post_id, author_id, account_owner_id, media)
             VALUES ($1, $2, $2, 'posts/foto.jpg')`,
            [post, author]
        );
        await pool.query(
            `INSERT INTO public.fragments (fragment_id, author_id, account_owner_id, content)
             VALUES ($1, $2, $2, 'texto')`,
            [fragment, author]
        );
    });

    afterAll(async () => {
        await pool.end();
    });

    it('1. ocultar un post → el autor recibe su aviso sin saber quién reportó', async () => {
        const id = await report(reporter, 'post', post);
        await report(reporter2, 'post', post, 'pending');

        const res = await request(app)
            .post(`/admin/reports/${id}/actions`)
            .set(as(MOD))
            .send({ action: 'hide_content', notes: 'Spam evidente' });
        expect(res.status).toBe(200);

        const [notice, ...rest] = await notificationsOf(author);
        expect(rest).toHaveLength(0);
        expect(notice).toMatchObject({
            type: 'moderation',
            moderation_action: 'hide_content',
            post_id: post,
            actor_id: null,
        });
        const serialized = JSON.stringify(notice);
        expect(serialized).not.toContain(reporter);
        expect(serialized).not.toContain(reporter2);
        expect(serialized).not.toContain(MOD);
        expect(serialized).not.toContain('Spam evidente');
    });

    it('2. todos los que reportaron reciben "revisamos tu reporte" sin la sanción', async () => {
        for (const id of [reporter, reporter2]) {
            const notices = await notificationsOf(id);
            expect(notices).toHaveLength(1);
            expect(notices[0]).toMatchObject({
                type: 'report_reviewed',
                actor_id: null,
                moderation_action: null,
                post_id: null,
                fragment_id: null,
                message_id: null,
            });
        }
    });

    it('una advertencia avisa al autor; descartar solo avisa al que reportó', async () => {
        const warned = await report(reporter, 'fragment', fragment);
        await request(app)
            .post(`/admin/reports/${warned}/actions`)
            .set(as(MOD))
            .send({ action: 'warn' })
            .expect(200);

        const dismissed = await report(reporter2, 'profile', author);
        await request(app)
            .post(`/admin/reports/${dismissed}/actions`)
            .set(as(MOD))
            .send({ action: 'dismiss' })
            .expect(200);

        const authorNotices = await notificationsOf(author);
        expect(authorNotices.map((n) => n.moderation_action)).toEqual([
            'hide_content',
            'warn',
        ]);
        expect(authorNotices[1].fragment_id).toBeNull();
        expect(await notificationsOf(reporter)).toHaveLength(2);
        expect(await notificationsOf(reporter2)).toHaveLength(2);
    });

    it('la base no acepta una notificación de moderación con actor', async () => {
        await expect(
            pool.query(
                `INSERT INTO public.notifications (user_id, type, actor_id, moderation_action)
                 VALUES ($1, 'moderation', $2, 'warn')`,
                [author, reporter]
            )
        ).rejects.toThrow(/notifications_moderation_anonymous/);
        await expect(
            pool.query(
                `INSERT INTO public.notifications (user_id, type, moderation_action)
                 VALUES ($1, 'report_reviewed', 'ban')`,
                [reporter]
            )
        ).rejects.toThrow(/notifications_moderation_action/);
    });

    it('un usuario no puede fingir un aviso de moderación ni a otro actor', async () => {
        const insertAs = (userId: string, sql: string, params: unknown[]) =>
            db.withUser(userId, (tx) => tx.query(sql, params));

        await expect(
            insertAs(
                reporter,
                `INSERT INTO public.notifications (user_id, type, moderation_action)
                 VALUES ($1, 'moderation', 'ban')`,
                [author]
            )
        ).rejects.toThrow(/row-level security|política de seguridad/);
        await expect(
            insertAs(
                reporter,
                `INSERT INTO public.notifications (user_id, type, actor_id)
                 VALUES ($1, 'new_follower', $2)`,
                [author, reporter2]
            )
        ).rejects.toThrow(/row-level security|política de seguridad/);

        await insertAs(
            reporter,
            `INSERT INTO public.notifications (user_id, type, actor_id)
             VALUES ($1, 'new_follower', $2)`,
            [author, reporter]
        );
    });

    it('el dueño solo puede marcar sus avisos como leídos', async () => {
        const [notice] = await notificationsOf(author);
        await db.withUser(author, (tx) =>
            tx.query(
                'UPDATE public.notifications SET is_read = true WHERE notification_id = $1',
                [notice.notification_id]
            )
        );
        await expect(
            db.withUser(author, (tx) =>
                tx.query(
                    `UPDATE public.notifications SET moderation_action = 'warn'
                     WHERE notification_id = $1`,
                    [notice.notification_id]
                )
            )
        ).rejects.toThrow(/permission denied|permiso denegado/);
    });
});
