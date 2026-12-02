import { randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createDatabase } from '../src/db/with-user.js';

const MOD = 'c1c1c1c1-0000-4000-8000-0000000000c1';
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('ocultar mensajes de chat (Postgres)', () => {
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

    const sender = randomUUID();
    const member = randomUUID();
    const chat = randomUUID();
    let message: string;
    let report: string;

    beforeAll(async () => {
        await pool.query(
            `INSERT INTO public.users (user_id, full_name, username, email) VALUES
             ($1, 'Mod', 'chat_mod', 'chat_mod@test.local')
             ON CONFLICT (user_id) DO NOTHING`,
            [MOD]
        );
        for (const id of [sender, member]) {
            await pool.query(
                `INSERT INTO public.users (user_id, full_name, username, email)
                 VALUES ($1, 'Chat', $2, $3)`,
                [id, `chat_${id.slice(0, 8)}`, `${id}@test.local`]
            );
        }
        await pool.query(
            'INSERT INTO public.chat (chat_id, created_by) VALUES ($1, $2)',
            [chat, sender]
        );
        await pool.query(
            'INSERT INTO public.chat_members (chat_id, user_id) VALUES ($1, $2), ($1, $3)',
            [chat, sender, member]
        );
        await pool.query(
            `INSERT INTO public.messages (chat_id, sender_id, content, created_at)
             VALUES ($1, $2, 'hola', now() - interval '1 minute')`,
            [chat, sender]
        );
        const sent = await pool.query<{ message_id: string }>(
            `INSERT INTO public.messages (chat_id, sender_id, content)
             VALUES ($1, $2, 'mensaje ofensivo') RETURNING message_id`,
            [chat, sender]
        );
        message = sent.rows[0]!.message_id;
        const created = await pool.query<{ report_id: string }>(
            `INSERT INTO public.reports (reporter_id, target_type, target_id, reason, status, assigned_to)
             VALUES ($1, 'message', $2, 'bullying', 'in_review', $3) RETURNING report_id`,
            [member, message, MOD]
        );
        report = created.rows[0]!.report_id;
    });

    afterAll(async () => {
        await pool.end();
    });

    const history = (userId: string) =>
        db.withUser(userId, async (tx) => {
            const { rows } = await tx.query<{ content: string }>(
                'SELECT content FROM public.messages WHERE chat_id = $1 ORDER BY created_at',
                [chat]
            );
            return rows.map((row) => row.content);
        });

    const lastInInbox = (userId: string) =>
        db.withUser(userId, async (tx) => {
            const { rows } = await tx.query<{ last_msg_content: string }>(
                'SELECT last_msg_content FROM public.get_inbox($1) WHERE chat_id = $2',
                [userId, chat]
            );
            return rows[0]?.last_msg_content;
        });

    it('1. hide_content sobre un mensaje → ya no aparece en el chat para nadie', async () => {
        expect(await history(member)).toEqual(['hola', 'mensaje ofensivo']);
        expect(await lastInInbox(member)).toBe('mensaje ofensivo');

        const res = await request(app)
            .post(`/admin/reports/${report}/actions`)
            .set(as(MOD))
            .send({ action: 'hide_content' });
        expect(res.status).toBe(200);

        expect(await history(member)).toEqual(['hola']);
        expect(await history(sender)).toEqual(['hola']);
        expect(await lastInInbox(member)).toBe('hola');

        const byId = await db.withUser(member, (tx) =>
            tx.query('SELECT 1 FROM public.messages WHERE message_id = $1', [
                message,
            ])
        );
        expect(byId.rows).toHaveLength(0);
    });

    it('2. el autor no puede quitarle el hidden_at a su mensaje', async () => {
        await expect(
            db.withUser(sender, (tx) =>
                tx.query(
                    'UPDATE public.messages SET hidden_at = NULL WHERE message_id = $1',
                    [message]
                )
            )
        ).rejects.toThrow(/permission denied|permiso denegado/);

        const { rows } = await pool.query(
            'SELECT hidden_at IS NOT NULL AS hidden FROM public.messages WHERE message_id = $1',
            [message]
        );
        expect(rows[0].hidden).toBe(true);
    });

    it('el mensaje oculto aparece en el contenido oculto del autor y el detalle lo marca', async () => {
        const hidden = await request(app)
            .get(`/admin/users/${sender}/hidden-content`)
            .set(as(MOD));
        expect(hidden.body.items).toEqual([
            expect.objectContaining({
                type: 'message',
                id: message,
                excerpt: 'mensaje ofensivo',
            }),
        ]);

        const detail = await request(app)
            .get(`/admin/reports/${report}`)
            .set(as(MOD));
        expect(detail.body.content.state).toBe('hidden');
    });

    it('3. restaurar → el mensaje vuelve a aparecer', async () => {
        const res = await request(app)
            .post(`/admin/content/message/${message}/restore`)
            .set(as(MOD))
            .send({});
        expect(res.status).toBe(200);
        expect(await history(member)).toEqual(['hola', 'mensaje ofensivo']);
        expect(await lastInInbox(member)).toBe('mensaje ofensivo');
    });

    it('los miembros siguen pudiendo marcar mensajes como leídos', async () => {
        await db.withUser(member, (tx) =>
            tx.query(
                'UPDATE public.messages SET is_read = true WHERE chat_id = $1',
                [chat]
            )
        );
        const { rows } = await pool.query(
            'SELECT bool_and(is_read) AS all_read FROM public.messages WHERE chat_id = $1',
            [chat]
        );
        expect(rows[0].all_read).toBe(true);
    });
});
