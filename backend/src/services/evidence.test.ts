import { describe, expect, it } from 'vitest';
import type { BlobServiceClient } from '@azure/storage-blob';
import { saveEvidence } from './evidence.js';
import { REPORT_TARGETS } from '../helpers/resolve-target.js';

const REPORT_ID = '11111111-1111-4111-8111-111111111111';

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
        upload: async (body: string, _len: number, o?: any) => {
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

const txWith = (row: Record<string, unknown> | null) => ({
  query: async () => ({ rows: row ? [row] : [] }) as any,
});

describe('saveEvidence', () => {
  it('post con foto: guarda snapshot.json y copia la imagen', async () => {
    const { client, uploads, copies } = fakeBlob();
    const tx = txWith({ post_id: 'p1', author_id: 'u1', media: 'abc/foto.jpg', media_type: 'image' });

    const path = await saveEvidence({ tx, blob: client }, REPORT_ID, {
      contentType: REPORT_TARGETS.post,
      targetId: 'p1',
    });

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
    const tx = txWith({ comment_id: 'c1', user_id: 'u1', content: 'hola' });

    await saveEvidence({ tx, blob: client }, REPORT_ID, {
      contentType: REPORT_TARGETS.comment,
      targetId: 'c1',
    });

    expect(copies.size).toBe(0);
    expect([...uploads.keys()]).toEqual([`moderation-evidence/reports/${REPORT_ID}/snapshot.json`]);
  });

  it('rechaza media de más de 50 MB', async () => {
    const { client, uploads } = fakeBlob(51 * 1024 * 1024);
    const tx = txWith({ post_id: 'p1', author_id: 'u1', media: 'v.mp4', media_type: 'video' });

    await expect(
      saveEvidence({ tx, blob: client }, REPORT_ID, { contentType: REPORT_TARGETS.post, targetId: 'p1' }),
    ).rejects.toThrow('EVIDENCE_MEDIA_TOO_LARGE');
    expect(uploads.size).toBe(0);
  });
});