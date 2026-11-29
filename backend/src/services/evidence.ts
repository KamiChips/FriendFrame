import path from 'node:path';
import type { BlobServiceClient } from '@azure/storage-blob';
import type { Queryable } from '../db/with-user.js';
import { REPORT_TARGETS } from '../helpers/resolve-target.js';

const EVIDENCE_CONTAINER = 'moderation-evidence';
const MEDIA_CONTAINER = 'media';
const MAX_MEDIA_BYTES = 50 * 1024 * 1024;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Tablas fijas en el servidor: nada de esto viene del usuario.
const SOURCES: Record<REPORT_TARGETS, { table: string; idColumn: string }> = {
  [REPORT_TARGETS.post]: { table: 'posts', idColumn: 'post_id' },
  [REPORT_TARGETS.fragment]: { table: 'fragments', idColumn: 'fragment_id' },
  [REPORT_TARGETS.comment]: { table: 'comments', idColumn: 'comment_id' },
  [REPORT_TARGETS.message]: { table: 'messages', idColumn: 'message_id' },
  [REPORT_TARGETS.profile]: { table: 'users', idColumn: 'user_id' },
};

export interface EvidenceTarget {
  contentType: REPORT_TARGETS;
  targetId: string;
}

export interface EvidenceDeps {
  tx: Queryable;
  blob: BlobServiceClient;
}

/** Guarda la evidencia y devuelve la ruta para reports.evidence_path. */
export async function saveEvidence(
  { tx, blob }: EvidenceDeps,
  reportId: string,
  target: EvidenceTarget,
): Promise<string> {
  if (!UUID_RE.test(reportId)) throw new Error('INVALID_REPORT_ID');

  const src = SOURCES[target.contentType];
  const { rows } = await tx.query<Record<string, unknown>>(
    `SELECT * FROM ${src.table} WHERE ${src.idColumn} = $1`,
    [target.targetId],
  );
  const row = rows[0];
  if (!row) throw new Error('EVIDENCE_TARGET_NOT_FOUND');

  const prefix = `reports/${reportId}`;
  const evidence = blob.getContainerClient(EVIDENCE_CONTAINER);

  // Primero la media, para que si existe snapshot.json la evidencia esté completa.
  let mediaBlob: string | null = null;
  if (target.contentType === REPORT_TARGETS.post) {
    const sourceName = String(row.media);
    const source = blob.getContainerClient(MEDIA_CONTAINER).getBlobClient(sourceName);

    const props = await source.getProperties();
    if ((props.contentLength ?? 0) > MAX_MEDIA_BYTES) {
      throw new Error('EVIDENCE_MEDIA_TOO_LARGE');
    }

    const ext = path.extname(sourceName);
    mediaBlob = `${prefix}/media${/^\.[a-z0-9]{1,5}$/i.test(ext) ? ext : ''}`;

    // Copia del lado del servidor; conserva el Content-Type del original.
    const poller = await evidence.getBlobClient(mediaBlob).beginCopyFromURL(source.url);
    await poller.pollUntilDone();
  }

  const body = JSON.stringify({
    reportId,
    contentType: target.contentType,
    capturedAt: new Date().toISOString(),
    content: row,
    mediaBlob,
  });
  await evidence.getBlockBlobClient(`${prefix}/snapshot.json`).upload(
    body,
    Buffer.byteLength(body),
    { blobHTTPHeaders: { blobContentType: 'application/json' } },
  );

  return `${EVIDENCE_CONTAINER}/${prefix}`;
}