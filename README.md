# FriendFrame

El proyecto FriendFrame tiene como objetivo principal el desarrollo de una plataforma móvil nativa diseñada bajo un enfoque multiplataforma (Android, iOS y web) utilizando React Native y Expo. Esta aplicación busca resolver la falta de autenticidad en las redes sociales tradicionales: publicaciones, fragmentos, comentarios, likes, chat, grupos y notificaciones entre amigos.

El proyecto se está extendiendo con un **panel de moderación** (frontend web + API propia) hospedado en **Azure**, para revisar reportes de contenido con evidencia protegida.

---

## Estado del proyecto

| Parte                       | Carpeta      | Estado                                                                                  |
| --------------------------- | ------------ | --------------------------------------------------------------------------------------- |
| App móvil                   | `frontend/`  | ✅ En desarrollo activo (sobre Supabase)                                                |
| Infraestructura en Azure    | `infra/`     | ✅ Lista: frontend, backend, base de datos, blob y Key Vault en Terraform               |
| API del panel de moderación | `backend/`   | 🚧 Por iniciar                                                                          |
| Panel de moderación (web)   | `admin-web/` | 🚧 En desarrollo: Vite + React + TS con datos simulados ([README](admin-web/README.md)) |

---

## Tecnologías

### Lenguajes

| Lenguaje            | Dónde                                                              |
| ------------------- | ------------------------------------------------------------------ |
| **TypeScript**      | App móvil (`frontend/`)                                            |
| **SQL**             | Esquema y migraciones de Supabase (`frontend/supabase/migrations`) |
| **HCL** (Terraform) | Infraestructura (`infra/terraform`)                                |
| **PowerShell**      | Bootstrap de Azure (`infra/bootstrap`)                             |
| **YAML**            | GitHub Actions (`.github/workflows`)                               |

### App móvil (`frontend/`)

| Área                 | Tecnología                                                                                            |
| -------------------- | ----------------------------------------------------------------------------------------------------- |
| Framework            | **Expo 57** + **React Native 0.86** + **React 19**                                                    |
| Navegación           | **Expo Router** (rutas basadas en archivos, carpeta `app/`)                                           |
| Estilos              | **NativeWind 4** (Tailwind CSS para React Native)                                                     |
| Backend as a Service | **Supabase** (`@supabase/supabase-js`): Auth, Postgres, Storage, Realtime                             |
| Login social         | Google Sign-In (`@react-native-google-signin/google-signin`)                                          |
| Monitoreo de errores | **Sentry** (`@sentry/react-native`) con un logger seguro (`lib/logger/safeLogger.ts`)                 |
| Multimedia           | `expo-image`, `expo-image-picker`, `expo-image-manipulator`, `expo-media-library`, `expo-file-system` |
| Animaciones y gestos | `react-native-reanimated`, `react-native-gesture-handler`                                             |
| Notificaciones       | `expo-notifications`                                                                                  |
| Pruebas              | **Jest** + `jest-expo` + Testing Library (unitarias, de componentes y de integración)                 |
| Calidad de código    | ESLint (`eslint-config-expo`), Prettier, TypeScript                                                   |

### Infraestructura (`infra/`)

<<<<<<< HEAD
| Servicio de Azure             | Uso                                                        |
| ----------------------------- | ---------------------------------------------------------- |
| Static Web App                | Hosting del panel de moderación                            |
| App Service (Linux, Node 24)  | API del panel                                              |
| PostgreSQL Flexible Server 17 | Base de datos del panel                                    |
| Storage Account (Blob)        | Multimedia y evidencia de moderación (inmutable)           |
| Key Vault                     | Secretos de la API                                         |
| Managed Identities + OIDC     | GitHub Actions y la API entran a Azure **sin contraseñas** |
=======
| Servicio de Azure | Uso |
|---|---|
| Static Web App | Hosting del panel de moderación |
| Container Apps (Node 24, escala a cero) | API del panel |
| PostgreSQL Flexible Server 17 | Base de datos del panel |
| Storage Account (Blob) | Multimedia y evidencia de moderación (inmutable) |
| Key Vault | Secretos de la API |
| Managed Identities + OIDC | GitHub Actions y la API entran a Azure **sin contraseñas** |
>>>>>>> 066fd9a594ae767b3a9afa01f913011ec77710ea

Todo se define con **Terraform** y se despliega desde **GitHub Actions**. Ver [infra/README.md](infra/README.md).

---

## Organización del repositorio

```
FriendFrame/
├── .github/workflows/
│   ├── ci.yml              # Lint, typecheck, pruebas y Prettier de la app móvil
│   └── infra.yml           # Terraform: plan en PRs, apply al hacer merge a main
├── frontend/               # App móvil (Expo / React Native)
│   ├── app/                # Pantallas y rutas (Expo Router)
│   │   ├── (auth)/         #   Login, registro, verificación
│   │   └── (tabs)/         #   Navegación principal
│   ├── components/         # Componentes reutilizables (ui/ = componentes base)
│   ├── context/            # Contextos de React: Auth, Chat, Notificaciones
│   ├── hooks/              # Hooks: feed, posts, comentarios, búsqueda, ajustes...
│   ├── services/supabase/  # Acceso a datos por dominio: auth, posts, feed, chat,
│   │                       #   social, interactions, notifications, profile, storage
│   ├── lib/                # Cliente de Supabase, Sentry y logger seguro
│   ├── navigation/         # Protección de rutas (RouteGuard)
│   ├── supabase/           # Configuración local y migraciones SQL
│   ├── __tests__/          # unit/, components/, integration/
│   ├── __mocks__/          # Mocks para Jest
│   ├── constants/  types/  assets/
│   ├── Dockerfile          # Imagen para pruebas y build web (nginx)
│   ├── eas.json            # Perfiles de build: development, staging y production
│   └── .env.example        # Variables que necesita la app (sin valores)
├── backend/                # API del panel de moderación (por iniciar)
├── admin-web/              # Panel de moderación web (Vite + React + TS)
├── infra/
│   ├── bootstrap/          # Script inicial de Azure (solo Owner)
│   ├── terraform/          # Recursos de Azure
│   └── README.md           # Guía de la infraestructura para el equipo
└── .gitleaksignore         # Falsos positivos revisados del escáner de secretos
```

---

## Levantar la app móvil

### Requisitos

- **Node.js 20+** (el CI usa Node 20)
- **npm**
- Para correr en dispositivo o emulador: Android Studio (Android), Xcode (iOS, solo macOS) o la app **Expo Go**
- Acceso al proyecto de Supabase del equipo

### Pasos

```bash
cd frontend
npm install
```

Crea `frontend/.env.local` a partir de `.env.example` y pide los valores al equipo:

```bash
cp .env.example .env.local
```

| Variable                   | Descripción                                      |
| -------------------------- | ------------------------------------------------ |
| `EXPO_PUBLIC_SUPABASE_URL` | URL del proyecto de Supabase                     |
| `EXPO_PUBLIC_SUPABASE_KEY` | Llave **pública** (anon/publishable) de Supabase |
| `EXPO_PUBLIC_SENTRY_DNS`   | DSN de Sentry                                    |
| `EXPO_PUBLIC_SENTRY_DEBUG` | Activa el modo debug de Sentry                   |
| `EXPO_PUBLIC_APP_ENV`      | Ambiente de la app                               |

> Todo lo que empieza con `EXPO_PUBLIC_` **se compila dentro de la app** y cualquiera puede leerlo. Nunca pongas ahí una llave secreta (por ejemplo, la _service role_ de Supabase). Los datos los protegen las políticas **RLS** de Supabase.

Inicia la app:

```bash
npm start            # Expo: menú para Android, iOS, web o Expo Go
npm run android      # Build nativo en Android
npm run ios          # Build nativo en iOS
npm run web          # Versión web
```

### Pruebas

```bash
npm run test:unit          # Unitarias
npm run test:components    # Componentes
npm run test:integration   # Integración contra Supabase (requiere .env.test)
npm run test:ci            # Todo, con cobertura
```

Las pruebas de integración usan `frontend/.env.test` (no está en Git) con `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` y usuarios de prueba. Pídelo al equipo. **La service role key se salta RLS: nunca la uses en la app ni la compartas.**

### Calidad de código

```bash
npm run lint             # ESLint
npx tsc --noEmit         # Tipos
npx prettier --check .   # Formato
```

### Docker (opcional)

```bash
docker build --target test -t friendframe-test .
docker build --target web -t friendframe-web --build-arg EXPO_PUBLIC_SUPABASE_URL=... --build-arg EXPO_PUBLIC_SUPABASE_KEY=... .
```

La primera imagen corre las pruebas; la segunda genera el build web y lo sirve con nginx.

---

## Ambientes y builds con EAS

Los builds de Android e iOS se hacen en la nube con **[EAS Build](https://docs.expo.dev/build/introduction/)**. El proyecto en expo.dev es `kamilasantos10/frontend`.

### Ambientes

Cada perfil de `frontend/eas.json` toma sus variables de un ambiente de EAS y se conecta a su propio proyecto de Supabase:

| Ambiente       | Perfil de `eas.json` | Variables de EAS | Supabase               | Canal de updates | Para qué sirve                                 |
| -------------- | -------------------- | ---------------- | ---------------------- | ---------------- | ---------------------------------------------- |
| **Desarrollo** | `development`        | `development`    | Proyecto de desarrollo | `development`    | Programar con recarga en caliente (dev client) |
| **Staging**    | `staging`            | `preview`        | Proyecto de desarrollo | `staging`        | APK para probar antes de publicar              |
| **Producción** | `production`         | `production`     | Proyecto de producción | `production`     | Versión para la Play Store / App Store         |

> El ambiente de variables de staging se llama `preview` porque EAS solo tiene tres ambientes fijos (`development`, `preview` y `production`) y no se pueden renombrar. El nombre del perfil y del canal sí es `staging`, que es el que espera Sentry (`lib/sentry/sentry.ts`).

Producción usa **un proyecto de Supabase separado**, para que las pruebas y los datos de desarrollo nunca toquen los datos reales.

### Requisitos

1. Instala la CLI de EAS e inicia sesión:
   ```bash
   npm install -g eas-cli
   eas login
   ```
2. Pide que te agreguen como miembro de la cuenta en **expo.dev**. Sin eso no puedes hacer builds.
3. Para probar en el emulador: Android Studio con un dispositivo virtual cuya imagen diga **Google Play** (Google Sign-In la necesita).

### Variables de entorno

Las variables de cada ambiente **viven en EAS, no en el repo**. Para verlas o bajarlas a tu `.env.local`:

```bash
eas env:list --environment preview
eas env:pull --environment development
```

Para agregar o cambiar una:

```bash
eas env:create --environment preview --name EXPO_PUBLIC_SUPABASE_URL --value https://... --visibility plaintext
```

`EXPO_PUBLIC_APP_ENV` no se guarda en EAS: la define cada perfil en `eas.json`.

### Hacer un build

Todos los comandos se corren desde `frontend/`:

```bash
eas build --profile staging --platform android       # APK de prueba
eas build --profile development --platform android   # Dev client
eas build --profile production --platform android    # .aab para la Play Store
```

El build entra a una fila en la nube; el avance y los logs se ven en expo.dev → **Builds**.

### Instalarlo en el emulador

Abre el emulador desde Android Studio (**Device Manager → ▶**), espera a que cargue la pantalla de inicio y luego:

```bash
eas build:run --platform android --latest
```

Para trabajar con el build de `development` ya instalado:

```bash
npx expo start --dev-client
```

### Actualizaciones sin recompilar (OTA)

Si solo cambió código JavaScript (no dependencias nativas), se puede mandar una actualización a un canal sin hacer un build nuevo:

```bash
eas update --channel staging --environment preview --message "Descripción del cambio"
```

Cada build solo recibe las actualizaciones de su canal, así que un update a `staging` nunca llega a producción.

### Problemas comunes

| Problema                                                    | Solución                                                                                                                                                                                 |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `eas` no se reconoce                                        | Instala la CLI (`npm install -g eas-cli`) y abre una terminal nueva. También puedes usar `npx eas-cli ...`.                                                                              |
| El build falla en la fase **Prebuild**                      | Revisa que todas las imágenes de `app.json` existan en `assets/`. Para reproducirlo en local: `npx expo prebuild --platform android --no-install`.                                       |
| Google Sign-In da `DEVELOPER_ERROR`                         | El APK está firmado con la llave de EAS. Saca el SHA-1 con `eas credentials --platform android` y regístralo en Google Cloud como OAuth client **Android** (`com.friendframe.frontend`). |
| `eas build:run` falla con `emulator ... exited with code 1` | Arranca el emulador desde Android Studio antes de correr el comando.                                                                                                                     |

---

## Infraestructura

La guía para el equipo (accesos, cómo planear y aplicar cambios, secretos, costos y problemas comunes) está en **[infra/README.md](infra/README.md)**.

---

## Flujo de trabajo

- **Nadie hace push directo a `main`.** Todo entra por Pull Request con **2 aprobaciones**.
- Cada PR corre el CI de la app (`ci.yml`) y el `plan` de Terraform (`infra.yml`), que es obligatorio.
- Antes de aprobar un PR que toca `infra/`, **lee el plan** en el log del job.

## Seguridad y secretos

- Ningún secreto va en el código ni en Git. Los archivos `.env*` (salvo los `.example`), `*.tfvars`, `*.tfstate` y `*.tfplan` están en `.gitignore`.
- Los secretos de la API viven en **Azure Key Vault**, y GitHub Actions entra a Azure con **OIDC** (sin contraseñas guardadas).
- El historial se revisa con [gitleaks](https://github.com/gitleaks/gitleaks):
  ```bash
  gitleaks git . -v
  ```
  Si encuentra un falso positivo, se documenta en `.gitleaksignore` con un comentario que explique por qué.
