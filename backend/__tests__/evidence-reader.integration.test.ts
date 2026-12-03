import { randomUUID } from 'node:crypto';
import { BlobServiceClient, type ContainerClient } from '@azure/storage-blob';
import { beforeAll, describe, expect, it } from 'vitest';
import { CONTAINERS } from '../src/services/blob.js';
import {
    createEvidenceReader,
    type EvidenceReader,
} from '../src/services/evidence-reader.js';

const connectionString = process.env.AZURITE_CONNECTION_STRING;

describe.skipIf(!connectionString)('enlaces SAS de evidencia (Azurite)', () => {
    const reportId = randomUUID();
    const mediaBlob = `reports/${reportId}/media.jpg`;
    let container: ContainerClient;
    let media: ContainerClient;
    let reader: EvidenceReader;

    beforeAll(async () => {
        const blob = BlobServiceClient.fromConnectionString(connectionString!);
        container = blob.getContainerClient(CONTAINERS.evidence);
        reader = createEvidenceReader(blob);
        media = blob.getContainerClient(CONTAINERS.media);
        await container.createIfNotExists();
        await media.createIfNotExists();
        await media
            .getBlockBlobClient(`${reportId}/original.jpg`)
            .upload('original', 8);
        await container.getBlockBlobClient(mediaBlob).upload('imagen', 6, {
            blobHTTPHeaders: { blobContentType: 'image/jpeg' },
        });
        const snapshot = JSON.stringify({
            reportId,
            capturedAt: '2026-12-02T12:00:00.000Z',
            content: { description: 'hola', email: 'privado@test.local' },
            mediaBlob,
        });
        await container
            .getBlockBlobClient(`reports/${reportId}/snapshot.json`)
            .upload(snapshot, Buffer.byteLength(snapshot));
    });

    it('lee la evidencia y el enlace SAS abre la media', async () => {
        const links = await reader.read(reportId);
        expect(links?.snapshot.content.description).toBe('hola');
        expect(links?.mediaUrl).toContain('sp=r');

        const res = await fetch(links!.mediaUrl!);
        expect(res.status).toBe(200);
        expect(await res.text()).toBe('imagen');
    });

    it('el enlace caduca en 15 minutos', async () => {
        const links = await reader.read(reportId);
        const expiresIn = Date.parse(links!.expiresAt) - Date.now();
        expect(expiresIn).toBeGreaterThan(14 * 60_000);
        expect(expiresIn).toBeLessThanOrEqual(15 * 60_000);
    });

    it('un enlace vencido da 403', async () => {
        const expired = await reader.sasUrl(
            mediaBlob,
            new Date(Date.now() - 60_000)
        );
        expect((await fetch(expired)).status).toBe(403);
    });

    it('con el enlace no se puede escribir', async () => {
        const links = await reader.read(reportId);
        const res = await fetch(links!.mediaUrl!, {
            method: 'PUT',
            headers: { 'x-ms-blob-type': 'BlockBlob' },
            body: 'reemplazo',
        });
        expect(res.status).toBe(403);
    });

    it('sin SAS el blob no es accesible', async () => {
        const res = await fetch(container.getBlobClient(mediaBlob).url);
        expect([403, 404]).toContain(res.status);
    });

    it('un enlace solo sirve para su blob', async () => {
        const links = await reader.read(reportId);
        const other = links!.mediaUrl!.replace('media.jpg', 'snapshot.json');
        expect((await fetch(other)).status).toBe(403);
    });

    it('sin evidencia devuelve null', async () => {
        await expect(reader.read(randomUUID())).resolves.toBeNull();
    });

    it('rechaza ids que no son UUID', async () => {
        await expect(reader.read('../otro')).rejects.toThrow();
    });

    it('mediaUrl firma la media original y rechaza rutas raras', async () => {
        const url = await reader.mediaUrl(`${reportId}/original.jpg`);
        expect(url).toContain('sp=r');
        expect(await (await fetch(url!)).text()).toBe('original');

        await expect(
            reader.mediaUrl('../moderation-evidence/x')
        ).resolves.toBeNull();
        await expect(reader.mediaUrl('/absoluta.jpg')).resolves.toBeNull();
        await expect(reader.mediaUrl(null)).resolves.toBeNull();
    });
});
