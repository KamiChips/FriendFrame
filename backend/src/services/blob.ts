import { BlobServiceClient } from '@azure/storage-blob';

/** Contenedores que crea Terraform (infra/terraform/storage.tf). */
export const CONTAINERS = {
    media: 'media',
    evidence: 'moderation-evidence',
} as const;

export function createBlobClient(connectionString: string): BlobServiceClient {
    return BlobServiceClient.fromConnectionString(connectionString);
}
