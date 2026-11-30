import { loadSecretsFromKeyVault } from './config/key-vault.js';

// 1. Primero los secretos de Key Vault (solo si hay KEY_VAULT_URL)...
await loadSecretsFromKeyVault();

// 2. ...y DESPUÉS lo que depende de la configuración. Son imports dinámicos a
//    propósito: un import normal se ejecutaría antes de cargar los secretos.
const { env } = await import('./config/env.js');
const { createApp } = await import('./app.js');
const { createPool } = await import('./db/pool.js');
const { createBlobClient, CONTAINERS } = await import('./services/blob.js');

const pool = createPool(env.DATABASE_URL);
const blob = createBlobClient(env.BLOB_CONNECTION_STRING);

const app = createApp({
    nodeEnv: env.NODE_ENV,
    corsOrigins: env.CORS_ORIGINS,
    health: {
        db: () => pool.query('SELECT 1'),
        blob: () =>
            blob.getContainerClient(CONTAINERS.evidence).getProperties(),
    },
});

const server = app.listen(env.PORT, () => {
    // eslint-disable-next-line no-console
    console.log(`API escuchando en el puerto ${env.PORT}`);
});

// Container Apps manda SIGTERM al apagar una réplica (por ejemplo, al escalar a cero):
// cerrar el servidor y el pool limpio para no dejar conexiones colgadas en Postgres.
process.on('SIGTERM', () => {
    server.close(() => {
        void pool.end().finally(() => process.exit(0));
    });
});