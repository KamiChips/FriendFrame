# admin-web · Consola de moderación de FriendFrame

Panel web del equipo de moderación; la interfaz está en inglés. Muestra la cola de reportes con su evidencia, permite tomar casos y sancionar, revisar cuentas, ver la bitácora y administrar el equipo. El build es un sitio estático que sirve Azure Static Web Apps y habla con la API de [`backend/`](../backend/README.md).

La app tiene dos modos y lo decide sola al arrancar:

| Modo         | Cuándo                                                 | Para qué                                                                |
| ------------ | ------------------------------------------------------ | ----------------------------------------------------------------------- |
| **Real**     | Existen `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY` | Inicia sesión con Supabase y lee todo de la API                         |
| **Simulado** | Faltan esas variables                                  | Datos de ejemplo en memoria: se recorre completa sin backend ni cuentas |

## Stack

| Pieza                 | Herramienta                                    | Para qué                                                                           |
| --------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------- |
| Base                  | React 19 + Vite + TypeScript                   | Arranque rápido y build estático                                                   |
| Rutas                 | React Router (modo datos)                      | Rutas, loaders que adelantan datos, 404 y errores por ruta                         |
| Datos del servidor    | TanStack Query                                 | Caché, reintentos e invalidación tras cada acción; la cola se actualiza cada 30 s  |
| Sesión                | Supabase Auth                                  | Inicio de sesión con las mismas cuentas de la app                                  |
| Estilos y componentes | Tailwind v4 + shadcn/ui                        | Tabla, diálogos, menús, pestañas y switches accesibles, con el tema de FriendFrame |
| Formularios           | react-hook-form + zod                          | Validación declarativa; los esquemas en `src/schemas` no dependen de React         |
| Gráficas              | Recharts (vía `components/ui/chart` de shadcn) | Barras y dona del dashboard                                                        |
| Avisos                | sonner                                         | Avisos de resultado abajo a la derecha                                             |
| Pruebas               | Vitest + Testing Library, Playwright           | Unitarias e integración en jsdom; E2E en navegador real                            |

## Correr la app

Requisitos: Node 20.19 o superior (el CI usa Node 22).

```powershell
cd admin-web
npm ci
npm run dev
```

Abre `http://localhost:5173`. Sin `.env.local` arranca en modo simulado.

### Modo real

1. Copia la configuración:

   ```powershell
   Copy-Item .env.example .env.local
   ```

2. Llena las variables:

   | Variable                 | Valor                                                                                                                         |
   | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
   | `VITE_API_URL`           | La API: `http://localhost:3000` si la corres en local ([backend/README](../backend/README.md)) o la URL de Azure              |
   | `VITE_SUPABASE_URL`      | La misma `EXPO_PUBLIC_SUPABASE_URL` de la app                                                                                 |
   | `VITE_SUPABASE_ANON_KEY` | La misma `EXPO_PUBLIC_SUPABASE_KEY` de la app (es la anon key, pública)                                                       |
   | `VITE_BLOB_URL`          | `https://<cuenta>.blob.core.windows.net`. Solo hace falta en el build: la CSP la usa para permitir imágenes y videos del Blob |

   Todo lo que empieza con `VITE_` termina dentro del JavaScript público. **Nunca** pongas ahí una contraseña, la service role key de Supabase ni una URL con SAS.

3. Entra con la cuenta de Supabase de alguien que tenga rol en `user_roles`. El primer admin se asigna con el script del [runbook](../docs/runbook.md#1-crear-el-primer-admin). Una cuenta sin rol ve "You don't have access to the panel".

La API solo acepta peticiones del navegador desde los orígenes de su `CORS_ORIGINS`. En local, cualquier `http://localhost` funciona porque la API no corre en modo `production`.

### Modo simulado: cuentas de prueba

Acepta cualquier contraseña de 6 o más caracteres con un correo `@friendframe.test`:

| Correo                                                                | Entra como                                                |
| --------------------------------------------------------------------- | --------------------------------------------------------- |
| `admin@friendframe.test` (o cualquier otro `@friendframe.test`)       | `@admin`, rol Admin                                       |
| `moderator@friendframe.test` (cualquiera que empiece con `moderator`) | `@moderator1`, rol Moderator: sin Audit log ni Team (403) |

Un correo de otro dominio muestra "You don't have access to the panel". Al recargar, los datos vuelven a su estado inicial.

## Scripts

| Comando                 | Qué hace                                                               |
| ----------------------- | ---------------------------------------------------------------------- |
| `npm run dev`           | Servidor de desarrollo con recarga al instante                         |
| `npm run build`         | Revisa tipos y genera `dist/`, con `staticwebapp.config.json` y su CSP |
| `npm run preview`       | Sirve `dist/` para probar el build                                     |
| `npm test`              | Pruebas unitarias y de integración (Vitest)                            |
| `npm run test:ci`       | Igual, con reporte de cobertura                                        |
| `npm run test:e2e`      | E2E con Playwright en modo simulado (hace el build y lo sirve solo)    |
| `npm run test:e2e:full` | E2E del flujo completo contra la API y una base real (ver abajo)       |
| `npm run lint`          | ESLint                                                                 |
| `npm run typecheck`     | TypeScript                                                             |
| `npm run format`        | Prettier (ordena también las clases de Tailwind)                       |

Playwright necesita un navegador. La primera vez: `npx playwright install chromium`. Si no quieres descargarlo, usa el Edge que ya trae Windows: `$env:PW_CHANNEL="msedge"; npm run test:e2e`.

### Prueba del flujo completo

`npm run test:e2e:full` levanta la API de `backend/`, un servidor que imita a Supabase Auth y el panel. Después recorre el caso de la demo: A reporta un post, B lo borra, la moderadora ve la evidencia y suspende a B, y la prueba revisa la bitácora. Necesita Postgres y Azurite; con el `docker-compose.yml` del backend:

```powershell
cd backend
docker compose up -d --wait
$env:MIGRATION_DATABASE_URL = "postgresql://postgres:postgres@localhost:5434/friendframe"
$env:BLOB_CONNECTION_STRING = "UseDevelopmentStorage=true"
npm ci
npm run migrate:up
npm run blob:init

cd ../admin-web
$env:E2E_DATABASE_URL = "postgresql://postgres:postgres@localhost:5434/friendframe"
npm run test:e2e:full
```

La prueba crea usuarios nuevos en cada corrida, así que se puede repetir sin limpiar la base. El CI (`.github/workflows/e2e.yml`) la corre tres veces seguidas en cada PR que toca `backend/` o `admin-web/`.

## Rutas

Los filtros viven en la URL, así que un enlace comparte exactamente la vista.

| Ruta                                   | Pantalla                                      |
| -------------------------------------- | --------------------------------------------- |
| `/`                                    | Login                                         |
| `/dashboard`                           | Dashboard                                     |
| `/reports`                             | Cola (pendientes)                             |
| `/reports?status=all&type=post&mine=1` | Cola filtrada: todos los estados, posts, míos |
| `/reports/<id>`                        | Detalle con evidencia                         |
| `/users?q=ana&status=banned`           | Búsqueda de usuarios                          |
| `/users/<id>?tab=hidden`               | Perfil, en la pestaña de contenido oculto     |
| `/audit?action=granted_role`           | Bitácora filtrada (solo admin)                |
| `/team`                                | Equipo (solo admin)                           |

En modo simulado los reportes van de `r1` a `r9` (`r3` tiene la evidencia expirada, `r6` está en revisión por otra persona, `r8` es una publicación borrada) y los usuarios de `u1` en adelante. Cualquier otra ruta, o un reporte o usuario que no existe, muestra el Error 404 dentro de la consola.

## Cómo está organizado

```
src/
  main.tsx, App.tsx      arranque: QueryClient, router y avisos
  router.tsx             tabla de rutas; cada página se descarga al visitarla y su loader adelanta los datos
  api/
    queries.ts           llaves y queryOptions de TanStack Query (staleTime, polling de 30 s)
    mutations.ts         acciones (tomar caso, resolver, restaurar...): invalidan la caché y avisan si fallan
  services/
    backend.ts           cliente de Supabase (sesión en sessionStorage) y cliente de la API
    api/client.ts        fetch a la API: agrega el Bearer, maneja 401 y traduce errores
    admin/               métricas del dashboard
    moderation/          fuente de datos de las pantallas
      types.ts           contrato ModerationService: lo que cualquier fuente debe ofrecer
      *-api.ts           implementación real, una por sección (cola, detalle, usuarios, equipo)
      mock.ts            implementación simulada en memoria
      index.ts           elige la implementación según las variables de entorno
  schemas/               zod: formularios (forms.ts) y filtros de la URL (search.ts)
  pages/                 una página por ruta; leen datos con TanStack Query
  components/
    ui/                  componentes de shadcn/ui (copiados, se pueden editar)
    common/              piezas propias reutilizables: DataTable, ConfirmDialog, FilterSelect, campos...
    layout/              AppLayout (menú lateral) y Page (cabecera de cada página)
    dashboard/ reports/ users/   tarjetas de cada sección
  constants/             etiquetas, opciones de filtros, rutas del menú
  fixtures/              datos de ejemplo del modo simulado
  lib/                   fechas, textos derivados y la CSP (funciones puras)
  styles.css             Tailwind + colores del diseño por tema (claro y oscuro)
public/theme.js          aplica el tema antes de pintar (archivo aparte para no necesitar 'unsafe-inline')
e2e/                     Playwright: moderation.spec.ts (simulado) y full/ (flujo completo)
staticwebapp.config.json rutas y cabeceras de Static Web Apps; el build le agrega la CSP
```

La regla se mantiene: **las páginas no saben de dónde vienen los datos**. Solo `api/` habla con `services/moderation`, y solo `services/moderation/index.ts` decide qué implementación se usa. Los permisos reales viven en el backend; el 403 de Bitácora y Equipo en la interfaz solo evita mostrar algo que la API va a rechazar.

### Sesión y seguridad

- Supabase Auth guarda la sesión en `sessionStorage`: cerrar la pestaña pide iniciar sesión de nuevo, y nunca se usa `localStorage`.
- Cada llamada a la API pasa por `src/services/api/client.ts`, que agrega `Authorization: Bearer`. Un 401 limpia la caché y regresa al login con aviso de sesión vencida.
- Tras 30 minutos sin actividad, el panel cierra la sesión.
- Cerrar sesión solo cierra la del panel (`scope: "local"`), no la de la app en el teléfono.
- React escapa todo el texto que viene de la API. El único `dangerouslySetInnerHTML` es el `<style>` de colores de las gráficas de shadcn (`components/ui/chart.tsx`): solo recibe los motivos de reporte, que la API valida contra una lista fija.
- La CSP (`src/lib/csp.ts`) solo permite scripts propios y conexiones a la API y a Supabase. `vite.config.ts` la escribe en `dist/staticwebapp.config.json` con las URLs del build, y el CI revisa que esté antes de desplegar.

### Por qué es eficiente

- **Código por ruta**: cada página es un archivo aparte que se descarga la primera vez que se visita. Recharts, la librería más pesada, solo baja al abrir el dashboard.
- **Datos en paralelo**: el loader de cada ruta pide los datos mientras se descarga el código de la página.
- **Caché**: los datos se consideran frescos 30 s; volver a una página ya vista es instantáneo. Tras una acción solo se vuelve a pedir lo que está en pantalla.
- **Sin parpadeo**: al cambiar un filtro se siguen viendo los resultados anteriores hasta que llegan los nuevos.
- **Static Web Apps**: `staticwebapp.config.json` manda todas las rutas a `index.html` (recargar `/reports/<id>` funciona) y deja en caché un año los archivos de `assets/`, que llevan hash en el nombre.

## Despliegue

Al hacer merge a `main` de un PR que toque `admin-web/`, `.github/workflows/admin-web.yml` corre lint, tipos y pruebas, hace el build y lo sube a la Static Web App. El build toma `API_URL`, `SUPABASE_URL`, `SUPABASE_ANON_KEY` y `BLOB_URL` de las variables del repositorio (Settings → Secrets and variables → Actions → **Variables**). Si faltan las de Supabase, el panel desplegado queda en modo simulado.
