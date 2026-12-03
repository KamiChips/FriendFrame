import { pipeline, Readable, Transform } from 'node:stream';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import type { BlobServiceClient } from '@azure/storage-blob';
import { z } from 'zod';
import type { Database, Queryable } from '../db/with-user.js';
import { REPORT_TARGETS } from '../helpers/resolve-target.js';

const MEDIA_CONTAINER = 'media';
const MAX_MEDIA_BYTES = 50 * 1024 * 1024;
const REST_TIMEOUT_MS = 5_000;
const MEDIA_TIMEOUT_MS = 30_000;
const MEDIA_PATH_PREFIX = '/storage/v1/object/public/post-images/';
const REMOTE_MEDIA = /^https?:\/\//i;

const MEDIA_EXTENSIONS: Record<string, string> = {
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp',
    'image/gif': '.gif',
    'video/mp4': '.mp4',
    'video/quicktime': '.mov',
};

export class ImportError extends Error {}

const timestamp = z.string().min(1).max(64);

const SupabaseUser = z.object({
    user_id: z.uuid(),
    full_name: z.string().min(1).max(120),
    username: z.string().min(1).max(50),
    email: z.string().min(3).max(254).nullish(),
    profile_pic: z.string().max(2048).nullish(),
    created_at: timestamp,
    email_confirmed_at: timestamp.nullish(),
});

const SupabasePost = z.object({
    post_id: z.uuid(),
    author_id: z.uuid(),
    account_owner_id: z.uuid(),
    media: z.string().min(1).max(2048),
    media_type: z.enum(['image', 'video']),
    description: z.string().max(10_000).nullable(),
    created_at: timestamp,
});

const SupabaseFragment = z.object({
    fragment_id: z.uuid(),
    author_id: z.uuid(),
    account_owner_id: z.uuid(),
    content: z.string().max(10_000),
    created_at: timestamp,
});

const SupabaseComment = z.object({
    comment_id: z.uuid(),
    user_id: z.uuid(),
    post_id: z.uuid().nullable(),
    fragment_id: z.uuid().nullable(),
    parent_comment_id: z.uuid().nullable(),
    content: z.string().max(10_000),
    created_at: timestamp,
});

const SOURCES = {
    users: {
        schema: SupabaseUser,
        columns:
            'user_id,full_name,username,email,profile_pic,created_at,email_confirmed_at',
    },
    posts: {
        schema: SupabasePost,
        columns:
            'post_id,author_id,account_owner_id,media,media_type,description,created_at',
    },
    fragments: {
        schema: SupabaseFragment,
        columns: 'fragment_id,author_id,account_owner_id,content,created_at',
    },
    comments: {
        schema: SupabaseComment,
        columns:
            'comment_id,user_id,post_id,fragment_id,parent_comment_id,content,created_at',
    },
} as const;

type Sources = typeof SOURCES;
type Row<T extends keyof Sources> = z.infer<Sources[T]['schema']>;

export interface ImportRequest {
    token: string;
    reporterId: string;
    contentType: REPORT_TARGETS;
    targetId: string;
}

export type ImportReportTarget = (request: ImportRequest) => Promise<void>;

export interface SupabaseImporterOptions {
    supabaseUrl: string;
    anonKey: string;
    db: Database;
    blob: BlobServiceClient;
    fetch?: typeof fetch;
}

export function createSupabaseImporter({
    supabaseUrl,
    anonKey,
    db,
    blob,
    fetch: fetchFn = fetch,
}: SupabaseImporterOptions): ImportReportTarget {
    const origin = new URL(supabaseUrl).origin;

    return async ({ token, reporterId, contentType, targetId }) => {
        async function select<T extends keyof Sources>(
            table: T,
            filter: string
        ): Promise<Row<T>[]> {
            const url = new URL(`/rest/v1/${table}`, origin);
            url.search = `select=${SOURCES[table].columns}&${filter}`;
            let res: Response;
            try {
                res = await fetchFn(url, {
                    headers: {
                        apikey: anonKey,
                        Authorization: `Bearer ${token}`,
                        Accept: 'application/json',
                    },
                    redirect: 'error',
                    signal: AbortSignal.timeout(REST_TIMEOUT_MS),
                });
            } catch (error) {
                throw new ImportError(`SUPABASE_UNREACHABLE: ${table}`, {
                    cause: error,
                });
            }
            if (!res.ok) {
                throw new ImportError(`SUPABASE_${res.status}: ${table}`);
            }
            const parsed = z
                .array(SOURCES[table].schema)
                .safeParse(await res.json().catch(() => null));
            if (!parsed.success) {
                throw new ImportError(`SUPABASE_INVALID_ROWS: ${table}`);
            }
            return parsed.data as Row<T>[];
        }

        const one = async <T extends keyof Sources>(
            table: T,
            column: string,
            id: string
        ) => (await select(table, `${column}=eq.${id}`))[0] ?? null;

        async function ensureUsers(ids: string[]) {
            const wanted = [...new Set(ids)];
            const existing = await db.withSystem(async (tx) => {
                const { rows } = await tx.query<{ user_id: string }>(
                    'SELECT user_id FROM public.users WHERE user_id = ANY($1::uuid[])',
                    [wanted]
                );
                return new Set(rows.map((row) => row.user_id));
            });
            const missing = wanted.filter((id) => !existing.has(id));
            if (missing.length === 0) return;

            const users = await select(
                'users',
                `user_id=in.(${missing.join(',')})`
            );
            if (users.length === 0) return;

            await db.withSystem((tx) =>
                tx.query(
                    `INSERT INTO public.users (user_id, full_name, username, email, profile_pic, created_at, email_confirmed_at)
                     SELECT user_id, full_name, username, email, profile_pic, created_at, email_confirmed_at
                     FROM jsonb_to_recordset($1::jsonb) AS u(
                         user_id uuid, full_name text, username text, email text,
                         profile_pic text, created_at timestamptz, email_confirmed_at timestamptz)
                     ON CONFLICT DO NOTHING`,
                    [
                        JSON.stringify(
                            users.map((user) => ({
                                ...user,
                                email:
                                    user.email ??
                                    `sin-correo+${user.user_id}@friendframe.invalid`,
                            }))
                        ),
                    ]
                )
            );
        }

        async function copyMedia(postId: string, source: string) {
            let url: URL;
            try {
                url = new URL(source);
            } catch {
                throw new ImportError('MEDIA_URL_INVALID');
            }
            if (
                url.origin !== origin ||
                !url.pathname.startsWith(MEDIA_PATH_PREFIX) ||
                url.pathname.includes('..') ||
                url.username ||
                url.password
            ) {
                throw new ImportError('MEDIA_URL_NOT_ALLOWED');
            }

            let res: Response;
            try {
                res = await fetchFn(url, {
                    redirect: 'error',
                    signal: AbortSignal.timeout(MEDIA_TIMEOUT_MS),
                });
            } catch (error) {
                throw new ImportError('MEDIA_UNREACHABLE', { cause: error });
            }
            if (!res.ok || !res.body) {
                throw new ImportError(`MEDIA_${res.status}`);
            }

            const contentType = (res.headers.get('content-type') ?? '')
                .split(';')[0]!
                .trim()
                .toLowerCase();
            const extension = MEDIA_EXTENSIONS[contentType];
            if (!extension) throw new ImportError('MEDIA_TYPE_NOT_ALLOWED');

            const declared = Number(res.headers.get('content-length') ?? 0);
            if (declared > MAX_MEDIA_BYTES) {
                throw new ImportError('MEDIA_TOO_LARGE');
            }

            let received = 0;
            const limit = new Transform({
                transform(chunk: Buffer, _encoding, callback) {
                    received += chunk.length;
                    callback(
                        received > MAX_MEDIA_BYTES
                            ? new ImportError('MEDIA_TOO_LARGE')
                            : null,
                        chunk
                    );
                },
            });
            const body = pipeline(
                Readable.fromWeb(res.body as WebReadableStream),
                limit,
                () => undefined
            );

            const name = `posts/${postId}${extension}`;
            await blob
                .getContainerClient(MEDIA_CONTAINER)
                .getBlockBlobClient(name)
                .uploadStream(body, undefined, undefined, {
                    blobHTTPHeaders: { blobContentType: contentType },
                });
            return name;
        }

        const existingRow = <T>(sql: string, id: string) =>
            db.withSystem(async (tx: Queryable) => {
                const { rows } = await tx.query<T>(sql, [id]);
                return rows[0] ?? null;
            });

        async function ensurePost(postId: string): Promise<boolean> {
            const current = await existingRow<{ media: string }>(
                'SELECT media FROM public.posts WHERE post_id = $1',
                postId
            );
            if (current && !REMOTE_MEDIA.test(current.media)) return true;

            if (current) {
                const media = await copyMedia(postId, current.media);
                await db.withSystem((tx) =>
                    tx.query(
                        'UPDATE public.posts SET media = $2 WHERE post_id = $1',
                        [postId, media]
                    )
                );
                return true;
            }

            const post = await one('posts', 'post_id', postId);
            if (!post) return false;

            await ensureUsers([post.author_id, post.account_owner_id]);
            const media = await copyMedia(post.post_id, post.media);
            await db.withSystem((tx) =>
                tx.query(
                    `INSERT INTO public.posts (post_id, author_id, account_owner_id, media, media_type, description, created_at)
                     VALUES ($1, $2, $3, $4, $5, $6, $7)
                     ON CONFLICT (post_id) DO NOTHING`,
                    [
                        post.post_id,
                        post.author_id,
                        post.account_owner_id,
                        media,
                        post.media_type,
                        post.description,
                        post.created_at,
                    ]
                )
            );
            return true;
        }

        async function ensureFragment(fragmentId: string): Promise<boolean> {
            if (
                await existingRow(
                    'SELECT 1 FROM public.fragments WHERE fragment_id = $1',
                    fragmentId
                )
            ) {
                return true;
            }

            const fragment = await one('fragments', 'fragment_id', fragmentId);
            if (!fragment) return false;

            await ensureUsers([fragment.author_id, fragment.account_owner_id]);
            await db.withSystem((tx) =>
                tx.query(
                    `INSERT INTO public.fragments (fragment_id, author_id, account_owner_id, content, created_at)
                     VALUES ($1, $2, $3, $4, $5)
                     ON CONFLICT (fragment_id) DO NOTHING`,
                    [
                        fragment.fragment_id,
                        fragment.author_id,
                        fragment.account_owner_id,
                        fragment.content,
                        fragment.created_at,
                    ]
                )
            );
            return true;
        }

        async function ensureComment(commentId: string) {
            if (
                await existingRow(
                    'SELECT 1 FROM public.comments WHERE comment_id = $1',
                    commentId
                )
            ) {
                return;
            }

            const comment = await one('comments', 'comment_id', commentId);
            if (!comment) return;

            const parentReady = comment.post_id
                ? await ensurePost(comment.post_id)
                : comment.fragment_id
                  ? await ensureFragment(comment.fragment_id)
                  : false;
            if (!parentReady) return;

            await ensureUsers([comment.user_id]);
            await db.withSystem((tx) =>
                tx.query(
                    `INSERT INTO public.comments (comment_id, user_id, post_id, fragment_id, parent_comment_id, content, created_at)
                     VALUES ($1, $2, $3, $4,
                             (SELECT comment_id FROM public.comments WHERE comment_id = $5),
                             $6, $7)
                     ON CONFLICT (comment_id) DO NOTHING`,
                    [
                        comment.comment_id,
                        comment.user_id,
                        comment.post_id,
                        comment.fragment_id,
                        comment.parent_comment_id,
                        comment.content,
                        comment.created_at,
                    ]
                )
            );
        }

        await ensureUsers([reporterId]);

        switch (contentType) {
            case REPORT_TARGETS.post:
                await ensurePost(targetId);
                return;
            case REPORT_TARGETS.fragment:
                await ensureFragment(targetId);
                return;
            case REPORT_TARGETS.comment:
                await ensureComment(targetId);
                return;
            case REPORT_TARGETS.profile:
                await ensureUsers([targetId]);
                return;
            case REPORT_TARGETS.message:
                return;
        }
    };
}
