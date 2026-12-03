# Backend: API del panel de moderación

API en **Node 24 + TypeScript + Express 5**. Recibe los reportes de la app móvil y atiende al panel de moderación. En Azure corre en **Container Apps** y usa **PostgreSQL**, **Blob Storage** y **Key Vault**.

| Entorno | URL |
|---|---|
| Azure (dev) | `https://ca-friendframe-dev-api.wonderfulcoast-7f9f6046.centralus.azurecontainerapps.io` |
| Local | `http://localhost:3000` |

- `GET /health` responde `{"status":"ok","db":"ok","blob":"ok"}` cuando la API llega a la base de datos y al Blob, o `503` si alguno falla.
- Las rutas y sus respuestas están en **[openapi.yaml](openapi.yaml)** (ver [Documentación de la API](#documentación-de-la-api)).
- Qué hacer cuando algo falla en Azure: **[docs/runbook.md](../docs/runbook.md)**.

---

## Levantar la API

Hay dos formas. Si no tienes acceso a Azure o no quieres tocar la base compartida, usa la **opción A**.

| | A. Todo local con Docker | B. Contra Azure |
|---|---|---|
| Necesitas | Docker Desktop | Acceso a la suscripción y `az login` |
| Base de datos | Postgres en un contenedor, vacía, solo tuya | La de Azure, compartida con el equipo |
| Blob | Azurite (emulador) | Storage de Azure |
| Sirve para | Desarrollar, correr las pruebas, probar migraciones | Probar con datos reales |

### Requisitos

| Herramienta | Instalación (Windows) |
|---|---|
| Node.js 24 LTS | `winget install OpenJS.NodeJS.LTS` |
| Docker Desktop (opción A) | `winget install Docker.DockerDesktop` |
| Azure CLI (opción B) | `winget install Microsoft.AzureCLI` |
| PowerShell 7 (opción B, scripts del firewall) | `winget install Microsoft.PowerShell` |

```powershell
cd backend
npm ci
```

### Opción A: todo local con Docker

1. Abre Docker Desktop y levanta Postgres 17 y Azurite:

   ```powershell
   docker compose up -d --wait
   ```

   Postgres queda en el puerto **5434**, para no chocar con un Postgres instalado en Windows, y Azurite en el **10000**.

2. Copia la configuración local:

   ```powershell
   Copy-Item .env.docker.example .env
   ```

   Sus valores solo funcionan en tu máquina. Si ya tenías un `.env` para Azure, guárdalo antes con otro nombre.

3. Crea las tablas y los contenedores del Blob:

   ```powershell
   $env:MIGRATION_DATABASE_URL = "postgresql://postgres:postgres@localhost:5434/friendframe"
   npm run migrate:up
   npm run blob:init
   ```

4. Arranca la API:

   ```powershell
   npm run dev
   ```

5. Abre `http://localhost:3000/health`. Debe decir `{"status":"ok","db":"ok","blob":"ok"}`.

La base empieza **vacía**. Sin token, las rutas protegidas responden `401`; con el token de alguien que no existe en tu base, `403` o `404`. Para ver el flujo completo con datos (reporte → evidencia → suspensión), corre la prueba E2E del panel: `npm run test:e2e:full` en `admin-web/` (ver su [README](../admin-web/README.md#prueba-del-flujo-completo)).

Para apagar todo: `docker compose down` (los datos se conservan). `docker compose down -v` borra también la base.

### Opción B: contra Azure

1. Pide que agreguen tu correo al bootstrap (`infra/bootstrap/bootstrap.ps1`) e inicia sesión:

   ```powershell
   az login
   az account set --subscription "<ID de la suscripción>"
   ```

2. Copia la configuración:

   ```powershell
   Copy-Item .env.example .env
   ```

   **No escribas ninguna contraseña en el `.env`.** Con `KEY_VAULT_URL`, la API lee `DATABASE_URL`, `BLOB_CONNECTION_STRING` y `JWT_SECRET` de Key Vault al arrancar, usando tu `az login`.

3. Día a día:

   ```powershell
   ./scripts/db-access.ps1 open    # abre la base de datos para tu IP
   npm run dev                     # API en http://localhost:3000, se recarga sola
   ./scripts/db-access.ps1 close   # al terminar, cierra el acceso
   ```

> ⚠️ **Todos usan la misma base de datos de Azure.** Si borras datos o corres una migración, le afecta a todo el equipo. Prueba las migraciones primero con la opción A.

> 🔒 **No dejes el firewall abierto.** Cierra tu regla al terminar. `./scripts/db-access.ps1 status` muestra qué reglas hay abiertas.

### Si algo no arranca

| Síntoma | Causa | Qué hacer |
|---|---|---|
| `Invalid Configuration. Check your .env` | Falta una variable o tiene un formato inválido | El mensaje dice cuál; compárala con [Variables de entorno](#variables-de-entorno) |
| `"db":"error"` con Docker | El contenedor no está arriba o el puerto está ocupado | `docker compose ps`; si el 5434 está ocupado, cámbialo en `docker-compose.yml` y en tu `.env` |
| `"db":"error"` con Azure | El firewall de Postgres bloquea tu IP | `./scripts/db-access.ps1 open` (tu IP de casa cambia: vuelve a abrir) |
| `"blob":"error"` con Docker | Faltan los contenedores en Azurite | `npm run blob:init` |
| `No se pudieron leer de Key Vault` | Falta `az login` o no tienes el rol *Key Vault Secrets Officer* | `az login`; si sigue, pide acceso |
| `password authentication failed` al migrar | `MIGRATION_DATABASE_URL` apunta a otro Postgres | Revisa el puerto: Docker usa el 5434 |
| Rutas protegidas con `503 AUTH_NOT_CONFIGURED` | Falta `SUPABASE_URL` | Agrégala al `.env` |
| Reportar desde la app da `404` con contenido que sí existe | Falta `SUPABASE_ANON_KEY` | Agrégala al `.env` (o a la Container App con Terraform) |
| Reportar da `503 CONTENT_SOURCE_UNAVAILABLE` | Supabase no respondió o devolvió datos o una foto que la API rechaza | Revisa el log `content import from supabase failed` |
| El panel oculta o sanciona pero la app sigue mostrándolo | Falta `SUPABASE_MODERATION_DATABASE_URL` | Sigue la sección 6 del [runbook](../docs/runbook.md#6-conectar-el-panel-con-supabase) |
| Una acción del panel da `503 MODERATION_SYNC_UNAVAILABLE` | Supabase rechazó la conexión o no respondió; no se aplicó en ningún lado | Revisa el log `moderation sync to supabase failed` y reintenta |
| `Falta certs/supabase-ca.crt` al arrancar | Existe el secreto pero no el certificado | Descárgalo de Supabase (Database → SSL Configuration) a `certs/supabase-ca.crt` |

---

## Variables de entorno

La API las valida con zod al arrancar (`src/config/env.ts`). Si falta una obligatoria, no arranca y dice cuál.

| Variable | Obligatoria | Qué es |
|---|---|---|
| `NODE_ENV` | No (`development`) | `development`, `test` o `production`. En `production`, CORS solo acepta `CORS_ORIGINS` |
| `PORT` | No (`3000`) | Puerto HTTP |
| `CORS_ORIGINS` | Sí | Orígenes del panel separados por coma, por ejemplo `http://localhost:5173` |
| `DATABASE_URL` | Sí\* | Conexión a Postgres. En Azure usa `app_user`, que no puede cambiar el schema |
| `BLOB_CONNECTION_STRING` | Sí\* | Conexión al Blob. `UseDevelopmentStorage=true` para Azurite |
| `JWT_SECRET` | Sí\* | Secreto de 32 caracteres o más |
| `SUPABASE_URL` | Para rutas protegidas | URL del proyecto de Supabase. La API descarga de ahí las llaves públicas para verificar tokens. No es secreta |
| `SUPABASE_JWT_SECRET` | No | Solo para proyectos de Supabase que firman con HS256. El nuestro usa ES256 |
| `SUPABASE_ANON_KEY` | Para reportar contenido de la app | Llave anon de Supabase (la misma `EXPO_PUBLIC_SUPABASE_KEY` de la app). Con ella la API trae de Supabase, con el token de quien reporta, el post, fragmento, comentario o perfil que todavía no está en Azure, junto con su autor y su foto. Sin ella esos reportes responden `404`. Es pública |
| `SUPABASE_MODERATION_DATABASE_URL` | Para que lo moderado se refleje en la app | Conexión al session pooler de Supabase con el rol `moderation_sync`, que solo puede ocultar o restaurar contenido y cambiar el estado de una cuenta. Sin ella el panel modera solo en Azure. Se lee de Key Vault (`supabase-moderation-url`) si existe |
| `TRUST_PROXY_HOPS` | No | Proxies delante de la API (`1` en producción si no se indica). El límite por IP usa la IP real del cliente |
| `KEY_VAULT_URL` | No | Si existe, las variables marcadas con \* se leen de Key Vault al arrancar |
| `AZURE_CLIENT_ID` | No | Identidad administrada con la que se lee Key Vault en Azure |

Variables que solo usan los scripts y las pruebas:

| Variable | La usa | Qué es |
|---|---|---|
| `MIGRATION_DATABASE_URL` | `npm run migrate:*`, `npm run seed:admin` | Conexión con permiso para cambiar el schema (`ffadmin` en Azure) |
| `TEST_DATABASE_URL` | `npm test` | Base para las pruebas de integración. Sin ella, esas pruebas se saltan |
| `AZURITE_CONNECTION_STRING` | `npm test` | Azurite para las pruebas de evidencia. Sin ella, esas pruebas se saltan |

---

## Scripts

| Script | Qué hace |
|---|---|
| `npm run dev` | API con recarga automática; lee tu `.env` |
| `npm run build` | Compila a `dist/` |
| `npm start` | Corre `dist/index.js` (lo que corre en Azure) |
| `npm run lint` / `npm run typecheck` | ESLint / tipos |
| `npm run format` | Prettier |
| `npm test` | Pruebas con Vitest |
| `npm run migrate:create -- <nombre>` | Crea `migrations/<fecha>_<nombre>.sql` con sus secciones Up y Down |
| `npm run migrate:up` / `migrate:down` | Aplica o revierte migraciones contra `MIGRATION_DATABASE_URL` |
| `./scripts/migrate.ps1 up` / `down` | Lo mismo en Azure, como `ffadmin` (agrega `--dry-run` para solo ver el SQL) |
| `npm run blob:init` | Crea los contenedores `media` y `moderation-evidence` en Azurite. Se niega a correr contra Azure |
| `npm run seed:admin -- --email <correo>` | Da rol admin a un usuario (ver [Primer admin del panel](#primer-admin-del-panel)) |

### Pruebas

Las pruebas unitarias corren sin nada más. Las de integración necesitan Postgres y Azurite; con la opción A ya los tienes:

```powershell
$env:TEST_DATABASE_URL = "postgresql://postgres:postgres@localhost:5434/friendframe"
$env:AZURITE_CONNECTION_STRING = "UseDevelopmentStorage=true"
npm test
```

El CI (`.github/workflows/backend.yml`) hace lo mismo con servicios de GitHub Actions y, además, corre las migraciones `up`, `down` y `up` en una base vacía.

### Migraciones

- Se escriben en SQL dentro de `migrations/` y nunca se editan una vez aplicadas: los cambios van en una migración nueva.
- Corren como `ffadmin`; la API usa `app_user` y no puede cambiar el schema.
- El historial vive en el schema `migrations`, fuera del alcance de `authenticated`.
- `migrations/20261202000000000_baseline.sql` es el schema que se migró de Supabase. En Azure ya existía, así que se marcó sin ejecutarlo (`./scripts/migrate.ps1 up 1 --fake`). En una base nueva corre normal.
- Toda tabla nueva en `public` hereda permisos de `authenticated` por los default privileges. Cada migración debe hacer `REVOKE` de lo que no necesite y activar RLS.

### Primer admin del panel

No hay ninguna ruta HTTP para crear admins. El primero se asigna con un script que solo funciona con la conexión de `ffadmin`; los siguientes se otorgan desde el panel (**Team**). El paso a paso está en el [runbook](../docs/runbook.md#1-crear-el-primer-admin).

### Conectarte a la base de Azure con un cliente SQL

Con el firewall abierto:

| Campo | Valor |
|---|---|
| Host | `psql-friendframe-dev-0507y.postgres.database.azure.com` |
| Puerto | `5432` |
| Base de datos | `friendframe` |
| Usuario | `ffadmin` (administrador, para migraciones) |
| Contraseña | `az keyvault secret show --vault-name kv-friendframe-dev0507y --name db-admin-password --query value -o tsv` |
| SSL | **Requerido** (`require` / `verify-full`) |

La API **no** usa `ffadmin`: usa `app_user`, que solo puede leer y escribir filas. Ver `infra/sql/001_app_users.sql`.

**Nunca** pegues una contraseña en el chat, en un issue, en un PR ni en el código.

---

## Documentación de la API

[`openapi.yaml`](openapi.yaml) describe todas las rutas: parámetros, bodies, respuestas y códigos de error. Para verla como página:

- **VS Code**: extensión *OpenAPI (Swagger) Editor* (`42Crunch.vscode-openapi`), y "Preview" sobre el archivo.
- **Navegador**: `npx @redocly/cli build-docs openapi.yaml -o api.html` y abre `api.html`. Se genera en tu máquina; no subas el HTML al repo.

La prueba `__tests__/openapi.test.ts` valida el archivo. También falla si una ruta del código no está documentada o si el documento describe una ruta que ya no existe. Cuando agregues o cambies una ruta, actualiza `openapi.yaml` en el mismo PR.

| Grupo | Rutas | Quién |
|---|---|---|
| Sistema | `GET /health` | Cualquiera, sin token |
| App | `GET /me/status`, `POST /reports`, `GET /reports/me` | Cualquier usuario con sesión |
| Cola | `/admin/me`, `/admin/metrics`, `/admin/reports...` | `moderator` o `admin` |
| Usuarios | `/admin/users...`, `/admin/content/{type}/{id}/restore` | `moderator` o `admin` |
| Administración | `/admin/audit`, `/admin/roles...` | Solo `admin` |

---

## Estructura

```
backend/
├── openapi.yaml               # Contrato de la API
├── docker-compose.yml         # Postgres + Azurite para la opción A
├── migrations/                # SQL de node-pg-migrate (Up y Down)
├── scripts/                   # migrate.ps1, db-access.ps1, seed-admin, init-blob
├── __tests__/                 # Pruebas de Vitest
└── src/
    ├── index.ts               # Arranque: lee Key Vault, valida config, conecta base y Blob
    ├── app.ts                 # Arma Express (helmet, CORS, límites, logs) sin abrir puerto
    ├── config/                # env.ts (zod) y key-vault.ts
    ├── db/                    # Pool, withUser/withSystem (RLS), rol y estado de cuenta
    ├── middleware/            # authenticate, account-status, require-role, límites, errores
    ├── routes/
    │   ├── health.ts, me.ts, reports.ts      # Rutas de la app
    │   └── admin/                            # Rutas del panel
    ├── schemas/               # Esquemas de zod compartidos
    ├── helpers/               # resolve-target: qué contenido se reporta y de quién es
    └── services/              # Blob, evidencia, bitácora y notificaciones
```

Cómo atiende la API una petición del panel:

1. `authenticate` verifica el token de Supabase y deja `req.user`.
2. `checkAccountStatus` rechaza cuentas suspendidas o baneadas.
3. `requireRole` revisa `user_roles`.
4. La ruta valida query y body con zod (`strictObject`: un campo de más es un `400`).
5. Las consultas van parametrizadas (`$1`, `$2`...) dentro de `withUser`, que aplica las políticas RLS del usuario, o de `withSystem` para acciones de moderación. Cada acción queda en `moderation_actions`.

---

## Despliegue

**No se despliega a mano.** Al hacer merge a `main` de un PR que toque `backend/`, el workflow `.github/workflows/backend.yml`:

1. Corre lint, typecheck, migraciones en una base vacía, pruebas y build.
2. Publica la imagen en `ghcr.io/kamichips/friendframe-api`.
3. Abre el firewall de Postgres solo para el runner, aplica las migraciones pendientes en Azure como `ffadmin` y lo vuelve a cerrar.
4. Despliega la imagen en la Container App.

En unos minutos tu cambio está en la URL de Azure. Los logs:

```powershell
az containerapp logs show --resource-group rg-friendframe-dev --name ca-friendframe-dev-api --tail 50
```

La infraestructura (Container App, base de datos, firewall, alertas...) se describe en [infra/README.md](../infra/README.md).
