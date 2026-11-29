import { createApp } from './app.js';
import { loadSecretsFromKeyVault } from './config/key-vault.js';

// 1. Primero los secretos de Key Vault (solo si hay KEY_VAULT_URL)...
await loadSecretsFromKeyVault();

// 2. ...y DESPUÉS validar la configuración. Es un import dinámico a propósito:
//    un import normal se ejecutaría antes de cargar los secretos.
const { env } = await import('./config/env.js');

const port = env.PORT;

const app = createApp();

app.listen(port, () => {
    // eslint-disable-next-line no-console
    console.log(`API escuchando en el puerto ${port}`);
});
