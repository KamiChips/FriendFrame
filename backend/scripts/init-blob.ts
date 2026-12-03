import { CONTAINERS, createBlobClient } from '../src/services/blob.js';

const SAMPLE_IMAGE = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
    'base64'
);

const connectionString = process.env.BLOB_CONNECTION_STRING;
if (!connectionString?.includes('UseDevelopmentStorage=true')) {
    process.stderr.write(
        'init-blob solo corre contra Azurite (BLOB_CONNECTION_STRING=UseDevelopmentStorage=true). En Azure los contenedores los crea Terraform.\n'
    );
    process.exit(1);
}

const blob = createBlobClient(connectionString);
for (const name of Object.values(CONTAINERS)) {
    const { succeeded } = await blob
        .getContainerClient(name)
        .createIfNotExists();
    process.stdout.write(`${name}: ${succeeded ? 'creado' : 'ya existía'}\n`);
}

await blob
    .getContainerClient(CONTAINERS.media)
    .getBlockBlobClient('posts/e2e.png')
    .uploadData(SAMPLE_IMAGE, {
        blobHTTPHeaders: { blobContentType: 'image/png' },
    });
process.stdout.write('media/posts/e2e.png: imagen de ejemplo lista\n');
