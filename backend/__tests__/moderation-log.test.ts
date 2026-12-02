import { describe, expect, it, vi } from 'vitest';
import type { Queryable } from '../src/db/with-user.js';
import { REPORT_TARGETS } from '../src/helpers/resolve-target.js';
import { logModerationAction } from '../src/services/moderation-log.js';

const MODERATOR = '3f1c2a5e-8b7d-4c6a-9e2f-1a2b3c4d5e6f';
const TARGET = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';

function fakeTx(rows: unknown[] = [{ action_id: 'accion-1' }]) {
    const query = vi.fn(async () => ({ rows }));
    return { tx: { query } as unknown as Queryable, query };
}

describe('logModerationAction', () => {
    it('inserta con parámetros y devuelve el id', async () => {
        const { tx, query } = fakeTx();
        const until = new Date('2026-12-10T00:00:00Z');

        const id = await logModerationAction(tx, {
            moderatorId: MODERATOR,
            action: 'suspend',
            targetType: REPORT_TARGETS.profile,
            targetId: TARGET,
            reportId: 'reporte-1',
            notes: '  Acoso repetido  ',
            suspendUntil: until,
        });

        expect(id).toBe('accion-1');
        const [sql, params] = query.mock.calls[0] as unknown as [
            string,
            unknown[],
        ];
        expect(sql).toMatch(/INSERT INTO public\.moderation_actions/);
        expect(sql).not.toContain(MODERATOR);
        expect(params).toEqual([
            MODERATOR,
            'suspend',
            'profile',
            TARGET,
            'reporte-1',
            'Acoso repetido',
            until,
            null,
        ]);
    });

    it('los opcionales vacíos van como null', async () => {
        const { tx, query } = fakeTx();
        await logModerationAction(tx, {
            moderatorId: MODERATOR,
            action: 'view_evidence',
            targetType: REPORT_TARGETS.post,
            targetId: TARGET,
            notes: '   ',
        });
        const [, params] = query.mock.calls[0] as unknown as [
            string,
            unknown[],
        ];
        expect(params.slice(4)).toEqual([null, null, null, null]);
    });

    it('si el INSERT falla, el error sube para revertir la transacción', async () => {
        const tx = {
            query: vi.fn(async () => {
                throw new Error('violates check constraint');
            }),
        } as unknown as Queryable;

        await expect(
            logModerationAction(tx, {
                moderatorId: MODERATOR,
                action: 'ban',
                targetType: REPORT_TARGETS.profile,
                targetId: TARGET,
            })
        ).rejects.toThrow('violates check constraint');
    });

    it('si no devuelve fila, falla', async () => {
        const { tx } = fakeTx([]);
        await expect(
            logModerationAction(tx, {
                moderatorId: MODERATOR,
                action: 'warn',
                targetType: REPORT_TARGETS.comment,
                targetId: TARGET,
            })
        ).rejects.toThrow('MODERATION_LOG_INSERT_FAILED');
    });
});
