import type { BlobServiceClient } from '@azure/storage-blob';
import pg from 'pg';
import type { Readable } from 'node:stream';
import request from 'supertest';
import {
    afterAll,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest';
import { createApp } from '../src/app.js';
import { createDatabase } from '../src/db/with-user.js';
import { REPORT_TARGETS } from '../src/helpers/resolve-target.js';
import { reportsRouter } from '../src/routes/reports.js';
import {
    createSupabaseImporter,
    type ImportReportTarget,
} from '../src/services/supabase-import.js';

const SUPABASE = 'https://proyecto.supabase.co';
const ANON = 'anon-key-publica-de-prueba';
const TOKEN = 'cabecera.e30.firma-del-reportero';

const REPORTER = '5b000000-0000-4000-8000-000000000001';
const AUTHOR = '5b000000-0000-4000-8000-000000000002';
const OWNER = '5b000000-0000-4000-8000-000000000003';
const COMMENTER = '5b000000-0000-4000-8000-000000000004';
const POST = '5b000000-0000-4000-8000-000000000101';
const MIGRATED_POST = '5b000000-0000-4000-8000-000000000102';
const LOCAL_POST = '5b000000-0000-4000-8000-000000000103';
const FRAGMENT = '5b000000-0000-4000-8000-000000000201';
const COMMENT = '5b000000-0000-4000-8000-000000000301';
const MISSING_PARENT = '5b000000-0000-4000-8000-000000000302';
const USERS = [REPORTER, AUTHOR, OWNER, COMMENTER];
const POSTS = [POST, MIGRATED_POST, LOCAL_POST];

const mediaUrl = (name: string) =>
    `${SUPABASE}/storage/v1/object/public/post-images/${AUTHOR}/${name}`;

const user = (id: string, username: string) => ({
    user_id: id,
    full_name: `Persona ${username}`,
    username,
    email: `${username}@test.local`,
    profile_pic: null,
    created_at: '2026-11-01T10:00:00+00:00',
    email_confirmed_at: '2026-11-01T10:05:00+00:00',
});

interface Remote {
    users: Record<string, unknown>[];
    posts: Record<string, unknown>[];
    fragments: Record<string, unknown>[];
    comments: Record<string, unknown>[];
    media: Record<string, { type: string; bytes: number; length?: string }>;
}

function remoteData(): Remote {
    return {
        users: [
            user(REPORTER, 'imp_reporter'),
            user(AUTHOR, 'imp_author'),
            user(OWNER, 'imp_owner'),
            { ...user(COMMENTER, 'imp_commenter'), email: null },
        ],
        posts: [
            {
                post_id: POST,
                author_id: AUTHOR,
                account_owner_id: OWNER,
                media: mediaUrl('foto.jpg'),
                media_type: 'image',
                description: 'post ofensivo',
                created_at: '2026-11-20T12:00:00+00:00',
            },
        ],
        fragments: [
            {
                fragment_id: FRAGMENT,
                author_id: AUTHOR,
                account_owner_id: OWNER,
                content: 'fragmento',
                created_at: '2026-11-21T12:00:00+00:00',
            },
        ],
        comments: [
            {
                comment_id: COMMENT,
                user_id: COMMENTER,
                post_id: null,
                fragment_id: FRAGMENT,
                parent_comment_id: MISSING_PARENT,
                content: 'comentario ofensivo',
                created_at: '2026-11-22T12:00:00+00:00',
            },
        ],
        media: {
            [mediaUrl('foto.jpg')]: { type: 'image/jpeg', bytes: 2048 },
            [mediaUrl('vieja.png')]: { type: 'image/png', bytes: 512 },
        },
    };
}

function fakeSupabase(remote: Remote) {
    const calls: { url: URL; init?: RequestInit }[] = [];
    const fetchFn = vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = new URL(String(input));
        calls.push({ url, init });

        const media = remote.media[url.href];
        if (media) {
            return new Response(new Uint8Array(media.bytes), {
                headers: {
                    'content-type': media.type,
                    'content-length': media.length ?? String(media.bytes),
                },
            });
        }

        const table = url.pathname.replace('/rest/v1/', '') as keyof Omit<
            Remote,
            'media'
        >;
        const filter = [...url.searchParams].find(([key]) => key !== 'select');
        if (!filter || !remote[table]) return new Response('[]');
        const [column, condition] = filter;
        const values = condition.startsWith('in.(')
            ? condition.slice(4, -1).split(',')
            : [condition.replace(/^eq\./, '')];
        return new Response(
            JSON.stringify(
                remote[table].filter((row) =>
                    values.includes(String(row[column]))
                )
            ),
            { headers: { 'content-type': 'application/json' } }
        );
    });
    return { fetchFn, calls };
}

function fakeBlob() {
    const uploads: { name: string; type?: string; bytes: number }[] = [];
    const blob = {
        getContainerClient: (container: string) => ({
            getBlockBlobClient: (name: string) => ({
                uploadStream: async (
                    stream: Readable,
                    _size?: number,
                    _buffers?: number,
                    options?: {
                        blobHTTPHeaders?: { blobContentType?: string };
                    }
                ) => {
                    let bytes = 0;
                    for await (const chunk of stream) bytes += chunk.length;
                    uploads.push({
                        name: `${container}/${name}`,
                        type: options?.blobHTTPHeaders?.blobContentType,
                        bytes,
                    });
                },
            }),
        }),
    } as unknown as BlobServiceClient;
    return { blob, uploads };
}

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('importar de Supabase al reportar', () => {
    const pool = new pg.Pool({ connectionString: url, max: 2 });
    const db = createDatabase(pool);

    async function cleanup() {
        await pool.query(
            'DELETE FROM public.reports WHERE reporter_id = ANY($1)',
            [USERS]
        );
        await pool.query(
            'DELETE FROM public.comments WHERE comment_id = ANY($1)',
            [[COMMENT, MISSING_PARENT]]
        );
        await pool.query(
            'DELETE FROM public.fragments WHERE fragment_id = $1',
            [FRAGMENT]
        );
        await pool.query('DELETE FROM public.posts WHERE post_id = ANY($1)', [
            POSTS,
        ]);
        await pool.query('DELETE FROM public.users WHERE user_id = ANY($1)', [
            USERS,
        ]);
    }

    function setup(remote = remoteData()) {
        const supabase = fakeSupabase(remote);
        const storage = fakeBlob();
        const importTarget = createSupabaseImporter({
            supabaseUrl: SUPABASE,
            anonKey: ANON,
            db,
            blob: storage.blob,
            fetch: supabase.fetchFn as unknown as typeof fetch,
        });
        return { importTarget, remote, ...supabase, ...storage };
    }

    function buildApp(importTarget: ImportReportTarget) {
        const saveEvidence = vi.fn(async () => 'reports/x');
        return createApp(
            {
                nodeEnv: 'test',
                verifyToken: async () => ({ id: REPORTER }),
                getAccountStatus: async () => ({
                    status: 'active',
                    suspendedUntil: null,
                }),
            },
            (app, deps) => {
                app.use(
                    reportsRouter({ ...deps, db, saveEvidence, importTarget })
                );
            }
        );
    }

    const report = (target_id: string, target_type = 'post') =>
        request(buildApp(current.importTarget))
            .post('/reports')
            .set('Authorization', `Bearer ${TOKEN}`)
            .send({ target_id, target_type, reason: 'hate speech' });

    let current: ReturnType<typeof setup>;

    const postRow = (id: string) =>
        pool
            .query<{
                author_id: string;
                account_owner_id: string;
                media: string;
                description: string | null;
            }>(
                'SELECT author_id, account_owner_id, media, description FROM public.posts WHERE post_id = $1',
                [id]
            )
            .then(({ rows }) => rows[0]);

    const userIds = () =>
        pool
            .query<{
                user_id: string;
            }>(
                'SELECT user_id FROM public.users WHERE user_id = ANY($1) ORDER BY user_id',
                [USERS]
            )
            .then(({ rows }) => rows.map((row) => row.user_id));

    beforeAll(cleanup);
    beforeEach(async () => {
        await cleanup();
        current = setup();
    });
    afterAll(async () => {
        await cleanup();
        await pool.end();
    });

    it('un post que solo existe en Supabase se importa con su autor, dueño y foto, y el reporte entra', async () => {
        const res = await report(POST);

        expect(res.status).toBe(201);
        expect(await userIds()).toEqual([REPORTER, AUTHOR, OWNER].sort());
        expect(await postRow(POST)).toEqual({
            author_id: AUTHOR,
            account_owner_id: OWNER,
            media: `posts/${POST}.jpg`,
            description: 'post ofensivo',
        });
        expect(current.uploads).toEqual([
            {
                name: `media/posts/${POST}.jpg`,
                type: 'image/jpeg',
                bytes: 2048,
            },
        ]);
    });

    it('consulta Supabase con la llave anon y el token de quien reporta, sin seguir redirecciones', async () => {
        await report(POST);

        const rest = current.calls.filter(({ url }) =>
            url.pathname.startsWith('/rest/v1/')
        );
        expect(rest.length).toBeGreaterThan(0);
        for (const { url: called, init } of rest) {
            expect(called.origin).toBe(SUPABASE);
            expect(init?.headers).toMatchObject({
                apikey: ANON,
                Authorization: `Bearer ${TOKEN}`,
            });
            expect(init?.redirect).toBe('error');
        }
        const media = current.calls.find(({ url }) =>
            url.pathname.includes('/post-images/')
        );
        expect(media?.init?.redirect).toBe('error');
        expect(media?.init?.headers).toBeUndefined();
    });

    it('un post que ya está en Azure con su foto no consulta Supabase', async () => {
        await pool.query(
            `INSERT INTO public.users (user_id, full_name, username, email) VALUES
             ($1, 'R', 'imp_reporter', 'imp_reporter@test.local'),
             ($2, 'A', 'imp_author', 'imp_author@test.local')`,
            [REPORTER, AUTHOR]
        );
        await pool.query(
            `INSERT INTO public.posts (post_id, author_id, account_owner_id, media)
             VALUES ($1, $2, $2, 'posts/local.jpg')`,
            [LOCAL_POST, AUTHOR]
        );

        const res = await report(LOCAL_POST);

        expect(res.status).toBe(201);
        expect(current.fetchFn).not.toHaveBeenCalled();
        expect(current.uploads).toEqual([]);
    });

    it('un post migrado con la URL de Supabase copia la foto a Azure y actualiza la ruta', async () => {
        await pool.query(
            `INSERT INTO public.users (user_id, full_name, username, email) VALUES
             ($1, 'R', 'imp_reporter', 'imp_reporter@test.local'),
             ($2, 'A', 'imp_author', 'imp_author@test.local')`,
            [REPORTER, AUTHOR]
        );
        await pool.query(
            `INSERT INTO public.posts (post_id, author_id, account_owner_id, media)
             VALUES ($1, $2, $2, $3)`,
            [MIGRATED_POST, AUTHOR, mediaUrl('vieja.png')]
        );

        const res = await report(MIGRATED_POST);

        expect(res.status).toBe(201);
        expect((await postRow(MIGRATED_POST))?.media).toBe(
            `posts/${MIGRATED_POST}.png`
        );
        expect(current.uploads.map((upload) => upload.name)).toEqual([
            `media/posts/${MIGRATED_POST}.png`,
        ]);
    });

    it('un comentario trae su fragmento y deja vacío el comentario padre que no existe en Azure', async () => {
        const res = await report(COMMENT, 'comment');

        expect(res.status).toBe(201);
        const { rows } = await pool.query(
            'SELECT user_id, fragment_id, parent_comment_id FROM public.comments WHERE comment_id = $1',
            [COMMENT]
        );
        expect(rows).toEqual([
            {
                user_id: COMMENTER,
                fragment_id: FRAGMENT,
                parent_comment_id: null,
            },
        ]);
        const { rows: commenter } = await pool.query(
            'SELECT email FROM public.users WHERE user_id = $1',
            [COMMENTER]
        );
        expect(commenter[0]?.email).toBe(
            `sin-correo+${COMMENTER}@friendframe.invalid`
        );
    });

    it('un perfil que solo existe en Supabase se importa', async () => {
        const res = await report(OWNER, 'profile');

        expect(res.status).toBe(201);
        expect(await userIds()).toEqual([REPORTER, OWNER].sort());
    });

    it('contenido que Supabase no devuelve → 404 y no se crea nada', async () => {
        const remote = remoteData();
        remote.posts = [];
        current = setup(remote);

        const res = await report(POST);

        expect(res.status).toBe(404);
        expect(res.body.error).toBe('NOT_FOUND');
        expect(await postRow(POST)).toBeUndefined();
    });

    it.each([
        [
            'otro dominio',
            'https://atacante.example/storage/v1/object/public/post-images/x.jpg',
        ],
        ['otro bucket', `${SUPABASE}/storage/v1/object/public/privado/x.jpg`],
        [
            'ruta con ..',
            `${SUPABASE}/storage/v1/object/public/post-images/../privado/x.jpg`,
        ],
        ['servicio interno', 'http://169.254.169.254/latest/meta-data'],
        ['no es URL', 'posts/../../etc/passwd'],
    ])(
        'rechaza la foto con %s: 503, no descarga nada y no guarda el post',
        async (_case, media) => {
            const remote = remoteData();
            remote.posts = [{ ...remote.posts[0], media }];
            current = setup(remote);

            const res = await report(POST);

            expect(res.status).toBe(503);
            expect(res.body.error).toBe('CONTENT_SOURCE_UNAVAILABLE');
            expect(
                current.calls.some(
                    ({ url }) => !url.pathname.startsWith('/rest/v1/')
                )
            ).toBe(false);
            expect(await postRow(POST)).toBeUndefined();
        }
    );

    it.each([
        ['un tipo que no es imagen ni video', { type: 'text/html', bytes: 10 }],
        [
            'un tamaño declarado mayor a 50 MB',
            { type: 'image/jpeg', bytes: 10, length: String(60 * 1024 * 1024) },
        ],
        [
            'más bytes de los permitidos aunque no lo declare',
            { type: 'image/jpeg', bytes: 50 * 1024 * 1024 + 1, length: '0' },
        ],
    ])('rechaza la foto con %s', async (_case, media) => {
        const remote = remoteData();
        remote.media[mediaUrl('foto.jpg')] = media;
        current = setup(remote);

        const res = await report(POST);

        expect(res.status).toBe(503);
        expect(await postRow(POST)).toBeUndefined();
    });

    it('Supabase caído → 503 CONTENT_SOURCE_UNAVAILABLE', async () => {
        current = setup();
        current.fetchFn.mockRejectedValue(new TypeError('fetch failed'));

        const res = await report(POST);

        expect(res.status).toBe(503);
        expect(res.body.error).toBe('CONTENT_SOURCE_UNAVAILABLE');
    });

    it('filas de Supabase con datos inválidos → 503 sin escribir en Azure', async () => {
        const remote = remoteData();
        remote.posts = [
            { ...remote.posts[0], author_id: "x'); DROP TABLE users; --" },
        ];
        current = setup(remote);

        const res = await report(POST);

        expect(res.status).toBe(503);
        expect(await postRow(POST)).toBeUndefined();
    });

    it('reportar un mensaje no consulta posts ni copia fotos', async () => {
        await importTargetDirect(REPORT_TARGETS.message);
        expect(
            current.calls.map(({ url }) =>
                url.pathname.replace('/rest/v1/', '')
            )
        ).toEqual(['users']);
        expect(current.uploads).toEqual([]);
    });

    const importTargetDirect = (contentType: REPORT_TARGETS) =>
        current.importTarget({
            token: TOKEN,
            reporterId: REPORTER,
            contentType,
            targetId: POST,
        });
});
