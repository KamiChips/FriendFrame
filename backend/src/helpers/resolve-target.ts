import type { Queryable } from '../db/with-user.js';

export enum REPORT_TARGETS {
    post = 'post',
    fragment = 'fragment',
    comment = 'comment',
    message = 'message',
    profile = 'profile',
}

export class HttpError extends Error {
    constructor(
        public status: number,
        public code: string
    ) {
        super(code);
    }
}
const notFound = () => new HttpError(404, 'NOT_FOUND');

interface ResolveTargetParams {
    tx: Queryable;
    userId: string;
    targetId: string;
    contentType: REPORT_TARGETS;
}

interface ResolvedTarget {
    target: Record<string, unknown>;
    targetOwnerId: string;
}

async function findOne<T>(
    tx: Queryable,
    sql: string,
    params: unknown[]
): Promise<T | null> {
    const { rows } = await tx.query<T>(sql, params);
    return rows[0] ?? null;
}

export async function resolveTarget({
    tx,
    userId,
    targetId,
    contentType,
}: ResolveTargetParams): Promise<ResolvedTarget> {
    let target: Record<string, unknown>;
    let ownerId: string;

    switch (contentType) {
        case REPORT_TARGETS.post: {
            const row = await findOne<{
                post_id: string;
                author_id: string;
            }>(tx, 'SELECT post_id, author_id FROM posts WHERE post_id = $1', [
                targetId,
            ]);
            if (!row) throw notFound();
            target = row;
            ownerId = row.author_id;
            break;
        }

        case REPORT_TARGETS.fragment: {
            const row = await findOne<{
                fragment_id: string;
                author_id: string;
            }>(
                tx,
                'SELECT fragment_id, author_id FROM fragments WHERE fragment_id = $1',
                [targetId]
            );
            if (!row) throw notFound();
            target = row;
            ownerId = row.author_id;
            break;
        }

        case REPORT_TARGETS.comment: {
            const row = await findOne<{
                comment_id: string;
                user_id: string;
            }>(
                tx,
                'SELECT comment_id, user_id FROM comments WHERE comment_id = $1',
                [targetId]
            );
            if (!row) throw notFound();
            target = row;
            ownerId = row.user_id;
            break;
        }

        case REPORT_TARGETS.message: {
            const msg = await findOne<{
                message_id: string;
                chat_id: string;
                sender_id: string;
                content: string;
                created_at: string;
            }>(
                tx,
                `SELECT m.message_id, m.chat_id, m.sender_id, m.content, m.created_at
                    FROM messages m
                    WHERE m.message_id = $1 AND is_chat_member(m.chat_id)`,
                [targetId]
            );
            if (!msg) throw notFound();
            target = msg;
            ownerId = msg.sender_id;
            break;
        }

        case REPORT_TARGETS.profile: {
            const profile = await findOne<{ user_id: string }>(
                tx,
                'SELECT user_id FROM users WHERE user_id = $1',
                [targetId]
            );
            if (!profile) throw notFound();
            target = profile;
            ownerId = profile.user_id;
            break;
        }

        default: {
            const _invalidType: never = contentType;
            throw new HttpError(400, 'INVALID_CONTENT_TYPE');
        }
    }

    if (ownerId === userId) throw new HttpError(400, 'CANNOT_REPORT_SELF');

    const blocks = await findOne<{ blocked: boolean }>(
        tx,
        'SELECT a_blocked_b OR b_blocked_a AS blocked FROM check_blocks_between($1, $2)',
        [userId, ownerId]
    );
    if (blocks?.blocked) throw notFound();

    return { target, targetOwnerId: ownerId };
}
