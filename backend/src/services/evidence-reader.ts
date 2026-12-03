import {
    BlobSASPermissions,
    SASProtocol,
    type BlobServiceClient,
} from '@azure/storage-blob';
import { z } from 'zod';
import { CONTAINERS } from './blob.js';

export const SAS_TTL_MS = 15 * 60 * 1000;

const REPORT_ID = z.uuid();
const CONTENT_MEDIA = /^(?!\/)(?!.*\.\.)[\w\-./]{1,300}$/;
const MEDIA_BLOB = /^reports\/[0-9a-f-]{36}\/media(\.[a-z0-9]{1,5})?$/i;

const snapshotSchema = z.object({
    capturedAt: z.string(),
    content: z.record(z.string(), z.unknown()),
    mediaBlob: z.string().nullable().optional(),
});

export type EvidenceSnapshot = z.infer<typeof snapshotSchema>;

export interface EvidenceLinks {
    snapshot: EvidenceSnapshot;
    mediaUrl: string | null;
    expiresAt: string;
}

export interface EvidenceReader {
    read(reportId: string): Promise<EvidenceLinks | null>;
    sasUrl(blobName: string, expiresOn?: Date): Promise<string>;
    mediaUrl(blobName: string | null): Promise<string | null>;
}

async function readText(stream: NodeJS.ReadableStream | undefined) {
    if (!stream) return '';
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks).toString('utf8');
}

export function createEvidenceReader(blob: BlobServiceClient): EvidenceReader {
    const container = blob.getContainerClient(CONTAINERS.evidence);
    const media = blob.getContainerClient(CONTAINERS.media);

    const sasUrl = async (
        blobName: string,
        expiresOn = new Date(Date.now() + SAS_TTL_MS)
    ) => {
        const client = container.getBlobClient(blobName);
        return client.generateSasUrl({
            permissions: BlobSASPermissions.parse('r'),
            expiresOn,
            protocol: client.url.startsWith('https://')
                ? SASProtocol.Https
                : SASProtocol.HttpsAndHttp,
        });
    };

    return {
        sasUrl,
        async mediaUrl(blobName) {
            if (!blobName || !CONTENT_MEDIA.test(blobName)) return null;
            const client = media.getBlobClient(blobName);
            return client.generateSasUrl({
                permissions: BlobSASPermissions.parse('r'),
                expiresOn: new Date(Date.now() + SAS_TTL_MS),
                protocol: client.url.startsWith('https://')
                    ? SASProtocol.Https
                    : SASProtocol.HttpsAndHttp,
            });
        },
        async read(reportId) {
            const id = REPORT_ID.parse(reportId);
            const snapshotBlob = container.getBlobClient(
                `reports/${id}/snapshot.json`
            );
            if (!(await snapshotBlob.exists())) return null;

            const download = await snapshotBlob.download();
            const snapshot = snapshotSchema.parse(
                JSON.parse(await readText(download.readableStreamBody))
            );

            const expiresOn = new Date(Date.now() + SAS_TTL_MS);
            const mediaBlob = snapshot.mediaBlob;
            const mediaUrl =
                mediaBlob &&
                MEDIA_BLOB.test(mediaBlob) &&
                mediaBlob.startsWith(`reports/${id}/`)
                    ? await sasUrl(mediaBlob, expiresOn)
                    : null;

            return { snapshot, mediaUrl, expiresAt: expiresOn.toISOString() };
        },
    };
}
