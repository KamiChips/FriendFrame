import { describe, expect, it, vi } from 'vitest';
import type { BlobServiceClient } from '@azure/storage-blob';
import { saveEvidence } from '../src/services/evidence.js';
import { REPORT_TARGETS } from '../src/helpers/resolve-target.js';

const REPORT_ID = '11111111-1111-4111-8111-111111111111';
const REPORTER_ID = 'u2';

const db = vi.hoisted(() => ({ row: undefined as Record<string, unknown> | undefined }));

vi.mock('../src/config/env.js', () => ({ env: { BLOB_CONNECTION_STRING: 'x' } }));
vi.mock('../src/db/with-user.js', () => ({
  withUser: async (_id: string, fn: (tx: unknown) => unknown) =>
    fn({ query: async () => ({ rows: db.row ? [db.row] : [] }) }),
}));

function fakeBlob(size = 1000) {
  const uploads = new Map<string, { body: string; type?: string }>();
  const copies = new Map<string, string>();
  const client = {
    getContainerClient: (container: string) => ({
      getBlobClient: (name: string) => ({
        url: `https://acct/${container}/${name}`,
        getProperties: async () => ({ contentLength: size }),
        beginCopyFromURL: async (url: string) => {
          copies.set(`${container}/${name}`, url);
          return { pollUntilDone: async () => ({}) };
        },
      }),
      getBlockBlobClient: (name: string) => ({
        upload: async (
          body: string,
          _len: number,
          o?: { blobHTTPHeaders?: { blobContentType?: string } },
        ) => {
          uploads.set(`${container}/${name}`, {
            body,
            type: o?.blobHTTPHeaders?.blobContentType,
          });
        },
      }),
    }),
  } as unknown as BlobServiceClient;
  return { client, uploads, copies };
}

describe('saveEvidence', () => {
  it('post con foto: guarda snapshot.json y copia la imagen', async () => {
    const { client, uploads, copies } = fakeBlob();
    db.row = { post_id: 'p1', author_id: 'u1', media: 'abc/foto.jpg', media_type: 'image' };

    const path = await saveEvidence(
      REPORTER_ID,
      REPORT_ID,
      { contentType: REPORT_TARGETS.post, targetId: 'p1' },
      client,
    );

    expect(path).toBe(`moderation-evidence/reports/${REPORT_ID}`);
    expect(copies.get(`moderation-evidence/reports/${REPORT_ID}/media.jpg`)).toBe(
      'https://acct/media/abc/foto.jpg',
    );
    expect(uploads.get(`moderation-evidence/reports/${REPORT_ID}/snapshot.json`)?.type).toBe(
      'application/json',
    );
  });

  it('comentario: solo snapshot.json', async () => {
    const { client, uploads, copies } = fakeBlob();
    db.row = { comment_id: 'c1', user_id: 'u1', content: 'hola' };

    await saveEvidence(
      REPORTER_ID,
      REPORT_ID,
      { contentType: REPORT_TARGETS.comment, targetId: 'c1' },
      client,
    );

    expect(copies.size).toBe(0);
    expect([...uploads.keys()]).toEqual([`moderation-evidence/reports/${REPORT_ID}/snapshot.json`]);
  });

  it('rechaza media de más de 50 MB', async () => {
    const { client, uploads } = fakeBlob(51 * 1024 * 1024);
    db.row = { post_id: 'p1', author_id: 'u1', media: 'v.mp4', media_type: 'video' };

    await expect(
      saveEvidence(
        REPORTER_ID,
        REPORT_ID,
        { contentType: REPORT_TARGETS.post, targetId: 'p1' },
        client,
      ),
    ).rejects.toThrow('EVIDENCE_MEDIA_TOO_LARGE');
    expect(uploads.size).toBe(0);
  });
});