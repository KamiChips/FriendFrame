# Backend: API del panel de moderación

API en **Node 24 + TypeScript + Express 5**. En Azure corre en **Container Apps** y usa **PostgreSQL**, **Blob Storage** y **Key Vault**.

| Entorno | URL |
|---|---|
| Azure (dev) | `https://ca-friendframe-dev-api.wonderfulcoast-7f9f6046.centralus.azurecontainerapps.io` |
| Local | `http://localhost:3000` |

`GET /health` responde `{"status":"ok","db":"ok","blob":"ok"}` cuando la API llega a la base de datos y al Blob (o `503` si alguno falla).

---

## Primera vez (cada integrante del equipo)

### 1. Requisitos

| Herramienta | Instalación (Windows) |
|---|---|
| Node.js 24 LTS | `winget install OpenJS.NodeJS.LTS` |
| Azure CLI | `winget install Microsoft.AzureCLI` |
| PowerShell 7 (para el script del firewall) | `winget install Microsoft.PowerShell` |

Y tener acceso a Azure: tu correo `@cetysuniversidad.edu.mx` debe estar en el bootstrap (`infra/bootstrap/bootstrap.ps1`). Si no, pídeselo a quien administra la infraestructura.

### 2. Inicia sesión en Azure

```powershell
az login
az account set --subscription "<ID de la suscripción>"
```

### 3. Instala y configura

```powershell
cd backend
npm ci
cp .env.example .env
```

**No tienes que escribir ninguna contraseña en el `.env`.** Con `KEY_VAULT_URL`, la API lee `DATABASE_URL`, `BLOB_CONNECTION_STRING` y `JWT_SECRET` de Key Vault al arrancar, usando tu `az login`.

---

## Día a día

```powershell
cd backend
./scripts/db-access.ps1 open    # 1. abre la base de datos para tu IP
npm run dev                     # 2. API en http://localhost:3000 (se recarga sola)
# ... trabajas ...
./scripts/db-access.ps1 close   # 3. al terminar, cierra el acceso
```

Comprueba que todo conecta en `http://localhost:3000/health`:

| Respuesta | Significa | Qué hacer |
|---|---|---|
| `{"status":"ok","db":"ok","blob":"ok"}` | Todo bien | — |
| `"db":"error"` | El firewall de Postgres bloquea tu IP | `./scripts/db-access.ps1 open` (tu IP de casa cambia: vuelve a abrir) |
| La API no arranca: `No se pudieron leer de Key Vault` | Falta `az login` o no tienes el rol *Key Vault Secrets Officer* | `az login`; si sigue, pide acceso |
| La API no arranca: `Configuración inválida` | Falta una variable en tu `.env` | Compara tu `.env` con `.env.example` |

> ⚠️ **Todos usan la misma base de datos de Azure.** Si borras datos o corres una migración, le afecta a todo el equipo. Avisa antes de cambiar el schema. Cuando exista el entorno local con Docker (tarea F0-07), cada quien tendrá su propia base.

> 🔒 **No dejes el firewall abierto.** Cierra tu regla al terminar. `./scripts/db-access.ps1 status` muestra qué reglas hay abiertas.

### Conectarte a la base con un cliente SQL (DBeaver, pgAdmin, VS Code...)

Con el firewall abierto:

| Campo | Valor |
|---|---|
| Host | `psql-friendframe-dev-0507y.postgres.database.azure.com` |
| Puerto | `5432` |
| Base de datos | `friendframe` |
| Usuario | `ffadmin` (administrador, para migraciones) |
| Contraseña | `az keyvault secret show --vault-name kv-friendframe-dev0507y --name db-admin-password --query value -o tsv` |
| SSL | **Requerido** (`require` / `verify-full`) |

La API **no** usa `ffadmin`: usa `app_user`, que solo puede leer y escribir filas (no crear ni borrar tablas). Ver `infra/sql/001_app_users.sql`.

**Nunca** pegues una contraseña en el chat, en un issue, en un PR ni en el código.

---

## Scripts

| Script | Qué hace |
|---|---|
| `npm run dev` | API con recarga automática, lee tu `.env` |
| `npm run build` | Compila a `dist/` |
| `npm start` | Corre `dist/index.js` (lo que corre en Azure) |
| `npm run lint` / `npm run typecheck` | ESLint / tipos |
| `npm test` | Pruebas (Vitest) |
| `npm run migrate:create -- <nombre>` | Crea `migrations/<fecha>_<nombre>.sql` con sus secciones Up y Down |
| `./scripts/migrate.ps1 up` / `down` | Aplica o revierte migraciones en Azure como `ffadmin` (agrega `--dry-run` para solo ver el SQL) |

### Migraciones

- Se escriben en SQL dentro de `migrations/` y nunca se editan una vez aplicadas: los cambios van en una migración nueva.
- Corren como `ffadmin`; la API usa `app_user` y no puede cambiar el schema.
- El historial vive en el schema `migrations`, fuera del alcance de `authenticated`.
- `migrations/20261202000000000_baseline.sql` es el schema que se migró de Supabase. En Azure ya existe, así que la primera vez se marca sin ejecutarlo: `./scripts/migrate.ps1 up 1 --fake`. Después, `up` normal. El baseline no se revierte si la base tiene usuarios.
- Toda tabla nueva en `public` hereda permisos de `authenticated` por los default privileges. Cada migración debe hacer `REVOKE` de lo que no necesite y activar RLS.

### Primer admin del panel

No hay ninguna ruta HTTP para crear admins: el primero se asigna con un script que solo funciona con la conexión de `ffadmin`. Los siguientes se otorgan desde el panel (`/admin/roles`).

```powershell
./scripts/db-access.ps1 open
./scripts/seed-admin.ps1 -Email persona@cetys.edu.mx
./scripts/db-access.ps1 close
```

- El usuario ya debe existir en `users`. Si no existe o ya es admin, el script termina con error y no cambia nada.
- Si era moderador, pasa a admin.
- En una base local: `MIGRATION_DATABASE_URL=<url> npm run seed:admin -- --email <correo>`.

## Estructura

```
src/
├── index.ts          # Arranque: lee Key Vault, valida config, conecta base y Blob
├── app.ts            # Crea la app de Express (sin abrir puerto: testeable)
├── config/
│   ├── env.ts        # Valida las variables con zod: si falta una, no arranca
│   └── key-vault.ts  # Lee los secretos de Key Vault (si hay KEY_VAULT_URL)
├── db/pool.ts        # Pool de conexiones a Postgres
├── services/blob.ts  # Cliente del Blob Storage
├── routes/health.ts  # GET /health
└── ...
```

## Despliegue

**No se despliega a mano.** Al hacer merge a `main` de un PR que toque `backend/`, el workflow `.github/workflows/backend.yml`:

1. Corre lint, typecheck, pruebas y build.
2. Publica la imagen en `ghcr.io/kamichips/friendframe-api`.
3. La despliega en la Container App.

En unos minutos tu cambio está en la URL de Azure. Los logs:

```powershell
az containerapp logs show --resource-group rg-friendframe-dev --name ca-friendframe-dev-api --tail 50
```

La infraestructura (Container App, base de datos, firewall...) se describe en [infra/README.md](../infra/README.md).
