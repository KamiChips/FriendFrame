import { loadSecretsFromKeyVault } from './config/key-vault.js';

// 1. Primero los secretos de Key Vault (solo si hay KEY_VAULT_URL)...
await loadSecretsFromKeyVault();

// 2. ...y DESPUÉS lo que depende de la configuración. Son imports dinámicos a
//    propósito: un import normal se ejecutaría antes de cargar los secretos.
const { env } = await import('./config/env.js');
const { createApp } = await import('./app.js');
const { createPool } = await import('./db/pool.js');
const { createBlobClient, CONTAINERS } = await import('./services/blob.js');
const { createSupabaseVerifier } = await import('./middleware/authenticate.js');
const { createStaffRoleLookup } = await import('./db/staff-roles.js');
const { createAccountStatusLookup } = await import('./db/account-status.js');
const { setDatabase } = await import('./db/with-user.js');
const { reportsRouter } = await import('./routes/reports.js');
const { saveEvidence } = await import('./services/evidence.js');
const { createEvidenceReader } = await import('./services/evidence-reader.js');
const { createSupabaseImporter } =
    await import('./services/supabase-import.js');
const { createModerationPool, createModerationSync } =
    await import('./services/moderation-sync.js');

const pool = createPool(env.DATABASE_URL);
const db = setDatabase(pool);
const blob = createBlobClient(env.BLOB_CONNECTION_STRING);

if (!env.SUPABASE_URL) {
    // eslint-disable-next-line no-console
    console.warn('Falta SUPABASE_URL: las rutas protegidas responderán 503');
}
if (!env.SUPABASE_ANON_KEY) {
    // eslint-disable-next-line no-console
    console.warn(
        'Falta SUPABASE_ANON_KEY: un reporte de contenido que no esté en Azure responderá 404'
    );
}

const importTarget =
    env.SUPABASE_URL && env.SUPABASE_ANON_KEY
        ? createSupabaseImporter({
              supabaseUrl: env.SUPABASE_URL,
              anonKey: env.SUPABASE_ANON_KEY,
              db,
              blob,
          })
        : undefined;

if (!env.SUPABASE_MODERATION_DATABASE_URL) {
    // eslint-disable-next-line no-console
    console.warn(
        'Falta SUPABASE_MODERATION_DATABASE_URL: lo que el panel oculte o sancione no llegará a la app'
    );
}

const moderationPool = env.SUPABASE_MODERATION_DATABASE_URL
    ? createModerationPool(
          env.SUPABASE_MODERATION_DATABASE_URL,
          new URL('../certs/supabase-ca.crt', import.meta.url)
      )
    : undefined;

const app = createApp(
    {
        nodeEnv: env.NODE_ENV,
        corsOrigins: env.CORS_ORIGINS,
        trustProxyHops: env.TRUST_PROXY_HOPS,
        health: {
            db: () => pool.query('SELECT 1'),
            blob: () =>
                blob.getContainerClient(CONTAINERS.evidence).getProperties(),
        },
        verifyToken: env.SUPABASE_URL
            ? createSupabaseVerifier({
                  supabaseUrl: env.SUPABASE_URL,
                  jwtSecret: env.SUPABASE_JWT_SECRET,
              })
            : undefined,
        getStaffRole: createStaffRoleLookup(db),
        getAccountStatus: createAccountStatusLookup(db),
        db,
        evidence: createEvidenceReader(blob),
        syncModeration: moderationPool
            ? createModerationSync(moderationPool)
            : undefined,
    },
    (app, deps) => {
        app.use(reportsRouter({ ...deps, db, saveEvidence, importTarget }));
    }
);

const server = app.listen(env.PORT, () => {
    // eslint-disable-next-line no-console
    console.log(`API escuchando en el puerto ${env.PORT}`);
});

// Container Apps manda SIGTERM al apagar una réplica (por ejemplo, al escalar a cero):
// cerrar el servidor y el pool limpio para no dejar conexiones colgadas en Postgres.
process.on('SIGTERM', () => {
    server.close(() => {
        void Promise.allSettled([pool.end(), moderationPool?.end()]).finally(
            () => process.exit(0)
        );
    });
});
