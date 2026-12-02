import type { StaffRole } from '../db/staff-roles.js';
import type { Queryable } from '../db/with-user.js';
import type { REPORT_TARGETS } from '../helpers/resolve-target.js';

export type ModerationAction =
    | 'claim'
    | 'view_evidence'
    | 'dismiss'
    | 'hide_content'
    | 'warn'
    | 'suspend'
    | 'ban'
    | 'restore'
    | 'grant_role'
    | 'revoke_role';

export interface ModerationLogEntry {
    // Siempre req.user.id: nunca del body ni de la query
    moderatorId: string;
    action: ModerationAction;
    targetType: REPORT_TARGETS;
    targetId: string;
    reportId?: string;
    notes?: string;
    suspendUntil?: Date;
    role?: StaffRole;
}

// Se llama con la misma transacción (tx) que aplica la acción: si el registro falla,
// la acción se revierte con él.
export async function logModerationAction(
    tx: Queryable,
    entry: ModerationLogEntry
): Promise<string> {
    const { rows } = await tx.query<{ action_id: string }>(
        `INSERT INTO public.moderation_actions
            (moderator_id, action, target_type, target_id, report_id, notes, suspend_until, role)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING action_id`,
        [
            entry.moderatorId,
            entry.action,
            entry.targetType,
            entry.targetId,
            entry.reportId ?? null,
            entry.notes?.trim() || null,
            entry.suspendUntil ?? null,
            entry.role ?? null,
        ]
    );

    const actionId = rows[0]?.action_id;
    if (!actionId) throw new Error('MODERATION_LOG_INSERT_FAILED');
    return actionId;
}
