import { DefaultAzureCredential } from '@azure/identity';
import { SecretClient } from '@azure/keyvault-secrets';

// Secretos de Key Vault -> variables de entorno que valida config/env.ts.
// Los nombres de la izquierda son los de Key Vault (los crea Terraform en key_vault.tf).
const SECRETS: Record<string, string> = {
    'database-url': 'DATABASE_URL',
    'blob-connection-string': 'BLOB_CONNECTION_STRING',
    'jwt-secret': 'JWT_SECRET',
};

const OPTIONAL_SECRETS: Record<string, string> = {
    'supabase-moderation-url': 'SUPABASE_MODERATION_DATABASE_URL',
};

/**
 * Si existe KEY_VAULT_URL, lee los secretos de Key Vault y los pone en process.env
 * ANTES de validar la configuración.
 *
 * - En Azure: Container Apps no permite referencias a Key Vault en entornos "Express",
 *   así que la API los lee ella misma con su identidad administrada (id-friendframe-api,
 *   rol Key Vault Secrets User). AZURE_CLIENT_ID indica cuál identidad usar. Sin contraseñas.
 * - En local: sin KEY_VAULT_URL no hace nada y se usa el .env de siempre.
 *
 * Nunca imprime valores, solo nombres.
 */
export async function loadSecretsFromKeyVault(): Promise<void> {
    const vaultUrl = process.env.KEY_VAULT_URL;
    if (!vaultUrl) return;

    const credential = new DefaultAzureCredential({
        managedIdentityClientId: process.env.AZURE_CLIENT_ID,
    });
    const client = new SecretClient(vaultUrl, credential);

    const missing: string[] = [];
    const skipped: string[] = [];
    await Promise.all(
        Object.entries({ ...SECRETS, ...OPTIONAL_SECRETS }).map(
            async ([secretName, envName]) => {
                // Una variable puesta a mano tiene prioridad sobre Key Vault
                if (process.env[envName]) return;
                try {
                    const secret = await client.getSecret(secretName);
                    if (secret.value) process.env[envName] = secret.value;
                } catch {
                    (secretName in OPTIONAL_SECRETS ? skipped : missing).push(
                        secretName
                    );
                }
            }
        )
    );

    if (skipped.length > 0) {
        // eslint-disable-next-line no-console
        console.warn(`Secretos opcionales sin leer: ${skipped.join(', ')}`);
    }

    if (missing.length > 0) {
        // eslint-disable-next-line no-console -- todavía no hay logger (F0-10)
        console.error(
            `No se pudieron leer de Key Vault: ${missing.join(', ')}. ` +
                'Revisa que la identidad tenga el rol Key Vault Secrets User y que el secreto exista.'
        );
        process.exit(1);
    }
}
