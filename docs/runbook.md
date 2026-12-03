# Runbook de operación

Qué hacer, paso a paso, en las tareas de operación del panel de moderación en Azure. Cada sección se puede seguir por separado.

Necesitas Azure CLI con acceso a la suscripción y, para las secciones 3 y 4, los clientes de PostgreSQL 17 o más nuevos (`psql`, `pg_dump`, `pg_restore`). Antes de cualquier sección:

```powershell
az login
az account set --subscription "<ID de la suscripción>"
```

| Recurso                | Nombre                                                                    |
| ---------------------- | ------------------------------------------------------------------------- |
| Resource group         | `rg-friendframe-dev`                                                      |
| API (Container App)    | `ca-friendframe-dev-api`                                                  |
| Panel (Static Web App) | `stapp-friendframe-dev-0507y`                                             |
| Postgres               | `psql-friendframe-dev-0507y` (base `friendframe`)                         |
| Key Vault              | `kv-friendframe-dev0507y`                                                 |
| Storage                | `az storage account list -g rg-friendframe-dev --query "[0].name" -o tsv` |

Varias secciones necesitan reiniciar la API para que lea de nuevo Key Vault. Siempre son los mismos comandos (el entorno es Express y no admite `revision restart`; `az rest` evita depender de la extensión de `containerapp`):

```powershell
$id = az containerapp show -g rg-friendframe-dev -n ca-friendframe-dev-api --query id -o tsv
az rest --method post --url "https://management.azure.com$id/stop?api-version=2024-03-01"
az containerapp show --ids $id --query properties.runningStatus -o tsv   # repetir hasta Stopped
az rest --method post --url "https://management.azure.com$id/start?api-version=2024-03-01"
az containerapp show --ids $id --query properties.runningStatus -o tsv   # repetir hasta Running
```

> **Reglas.** Nunca pegues un secreto en el chat, en un issue, en un PR ni en este documento. Cuando un comando lee un secreto, guárdalo en una variable de PowerShell y no lo imprimas. Avisa al equipo antes de cualquier paso que reinicie la API o cambie la base.

---

## 1. Crear el primer admin

El panel no tiene ninguna ruta HTTP para crear admins. El primero se asigna con un script que usa la conexión de `ffadmin`; después, ese admin da roles desde la pantalla **Team** del panel.

1. La persona debe existir en `public.users` de **Azure** con el mismo id que su cuenta de Supabase Auth. Las cuentas que existían cuando se migró la base desde Supabase ya están; una cuenta creada en la app después no llega sola, porque la app todavía escribe en Supabase. Para esas, copia su _UID_ de Supabase → Authentication → Users y pásalo con `-UserId` y `-Username`: el script la registra en Azure antes de asignar el rol.
1. Abre el firewall de Postgres para tu IP, asigna el rol y vuelve a cerrar:

   ```powershell
   cd backend
   ./scripts/db-access.ps1 open
   ./scripts/seed-admin.ps1 -Email persona@cetys.edu.mx
   ./scripts/seed-admin.ps1 -Email nueva@cetys.edu.mx -UserId <uid> -Username nueva -FullName "Nombre Apellido"
   ./scripts/seed-admin.ps1 -Email otra@cetys.edu.mx -Role moderator -UserId <uid> -Username otra
   ./scripts/db-access.ps1 close
   ```

1. La persona entra al panel con su cuenta. Un admin ve **Audit log** y **Team** en el menú; un moderador no.

| Si el script dice                        | Significa                                                                      |
| ---------------------------------------- | ------------------------------------------------------------------------------ |
| `No existe un usuario con el correo ...` | La cuenta no está en Azure: agrega `-UserId` y `-Username`, o revisa el correo |
| `El id ... ya pertenece a ...`           | Ese UID ya está registrado con otro correo                                     |
| `El username ... ya lo usa otra cuenta`  | Usa el mismo username que tiene en la app, o uno libre                         |
| Que ya tiene ese rol                     | No cambió nada                                                                 |
| `... es el único admin`                  | Asigna otro admin antes de bajarlo a moderador                                 |

Quitar un admin se hace desde **Team**. La API no deja quitar el rol al último admin ni que alguien cambie su propio rol.

---

## 2. Responder a una alerta

Las dos alertas llegan por correo a las direcciones de `contact_emails` (`infra/terraform/monitoring.tf`). Las dos mandan un segundo correo **Resolved** cuando el problema se arregla solo.

### "La API no responde /health" (severidad 1)

1. Mira qué falla:

   ```powershell
   $api = "https://" + (az containerapp show -g rg-friendframe-dev -n ca-friendframe-dev-api --query properties.configuration.ingress.fqdn -o tsv)
   Invoke-RestMethod "$api/health" -SkipHttpErrorCheck
   ```

2. Según la respuesta:

   | Respuesta        | Qué revisar                                                                                                                                                                                                                                              |
   | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `"db":"error"`   | `az postgres flexible-server show -g rg-friendframe-dev -n psql-friendframe-dev-0507y --query state -o tsv`. Si dice `Stopped`, enciéndelo con `az postgres flexible-server start ...`. Azure también enciende solo un servidor que lleva 7 días apagado |
   | `"blob":"error"` | Que la llave del Storage no haya cambiado sin actualizar Key Vault (ver [Llave del Storage](#llave-del-storage))                                                                                                                                         |
   | No responde      | Los logs del contenedor (abajo). Si dice `No se pudieron leer de Key Vault` o `Invalid Configuration`, falta un secreto o una variable                                                                                                                   |

3. Logs del contenedor:

   ```powershell
   az containerapp logs show -g rg-friendframe-dev -n ca-friendframe-dev-api --tail 100
   ```

### "Más de 5 errores 5xx en 5 minutos" (severidad 2)

1. Busca en los logs las peticiones con `statusCode` 500 o 503 y los mensajes `unhandled error`. Los logs nunca incluyen headers, bodies ni query strings; el `id` de cada petición sirve para seguirla.
2. Si empezó justo después de un despliegue, regresa a la imagen anterior. Cada imagen se publica con el SHA de su commit:

   ```powershell
   az containerapp update -g rg-friendframe-dev -n ca-friendframe-dev-api --image ghcr.io/kamichips/friendframe-api:<sha del commit anterior>
   ```

   Después corrige el error con un PR normal: el siguiente despliegue vuelve a la imagen nueva.

3. Si son `503` en todas las rutas protegidas, revisa `AUTH_NOT_CONFIGURED` (falta `SUPABASE_URL`) o la alerta de `/health`.

---

## 3. Rotar secretos

Rota un secreto cuando alguien deja el equipo, cuando sospechas que se filtró (ver [sección 5](#5-si-se-filtra-una-llave)) o como práctica cada semestre.

| Secreto (Key Vault)       | Qué protege                       | Quién lo usa                           | Cómo se rota                                                     |
| ------------------------- | --------------------------------- | -------------------------------------- | ---------------------------------------------------------------- |
| `database-url`            | Usuario `app_user` de Postgres    | La API                                 | [Contraseña de app_user](#contraseña-de-app_user)                |
| `db-admin-password`       | Usuario `ffadmin` de Postgres     | Migraciones, `seed-admin`, el equipo   | [Contraseña de ffadmin](#contraseña-de-ffadmin)                  |
| `blob-connection-string`  | Storage (evidencia y media)       | La API                                 | [Llave del Storage](#llave-del-storage)                          |
| `jwt-secret`              | Reservado para la API             | La API (hoy ninguna ruta firma con él) | [jwt-secret](#jwt-secret)                                        |
| `supabase-moderation-url` | Rol `moderation_sync` de Supabase | La API (ocultar y sancionar en la app) | Pasos 2 a 4 de la [sección 6](#6-conectar-el-panel-con-supabase) |

Las rotaciones que generan una contraseña nueva usan `terraform apply -replace`. El CI no acepta `-replace`, así que se corren desde una laptop, en `infra/terraform`, con tu `devs.tfvars`. Antes de aplicar, lee el plan: solo deben cambiar el `random_password` y lo que depende de él.

### Contraseña de app_user

Postgres no se entera solo de la contraseña nueva: hay que generarla, aplicarla en Postgres y reiniciar la API, en ese orden. Entre el paso 3 y el 4, las conexiones nuevas de la API fallan por unos segundos.

1. Genera la contraseña nueva. Terraform la guarda como versión nueva de `database-url`:

   ```powershell
   cd infra/terraform
   terraform apply -var-file="devs.tfvars" -replace="random_password.db_app"
   ```

2. Abre el firewall para tu IP:

   ```powershell
   ../../backend/scripts/db-access.ps1 open
   ```

3. Aplica la contraseña en Postgres:

   ```powershell
   $kv = "kv-friendframe-dev0507y"
   $appUrl = [Uri](az keyvault secret show --vault-name $kv --name database-url --query value -o tsv)
   $appPassword = [Uri]::UnescapeDataString($appUrl.UserInfo.Split(':', 2)[1])
   $env:PGPASSWORD = az keyvault secret show --vault-name $kv --name db-admin-password --query value -o tsv
   "ALTER ROLE app_user PASSWORD :'app_password';" | psql "host=psql-friendframe-dev-0507y.postgres.database.azure.com dbname=friendframe user=ffadmin sslmode=require" -v ON_ERROR_STOP=1 -v app_password="$appPassword"
   Remove-Item Env:PGPASSWORD; Remove-Variable appPassword, appUrl
   ```

   No vuelvas a correr `infra/sql/001_app_users.sql` para esto: también reparte permisos sobre todas las tablas y desharía los `REVOKE` de las migraciones (por ejemplo, la bitácora `moderation_actions` volvería a aceptar cambios).

4. Reinicia la API (comando al inicio de este documento) y revisa que `/health` diga `"db":"ok"`.
5. Cierra el firewall: `../../backend/scripts/db-access.ps1 close`.

### Contraseña de ffadmin

Terraform cambia la contraseña en el servidor y en Key Vault a la vez. La API no usa `ffadmin`, así que no hay que reiniciarla.

```powershell
cd infra/terraform
terraform apply -var-file="devs.tfvars" -replace="random_password.db_admin"
```

El CI y los scripts (`migrate.ps1`, `seed-admin.ps1`) leen la contraseña de Key Vault en cada uso. Si alguien la guardó en un cliente SQL, tiene que actualizarla ahí.

### Llave del Storage

1. Regenera la llave primaria:

   ```powershell
   $storage = az storage account list -g rg-friendframe-dev --query "[0].name" -o tsv
   az storage account keys renew -g rg-friendframe-dev --account-name $storage --key primary -o none
   ```

2. Actualiza `blob-connection-string`. El `apply` detecta la llave nueva y crea una versión del secreto:

   ```powershell
   cd infra/terraform
   terraform apply -var-file="devs.tfvars"
   ```

3. Reinicia la API y revisa que `/health` diga `"blob":"ok"`.

Los enlaces SAS de evidencia que ya se entregaron dejan de funcionar al regenerar la llave. Vencían en 15 minutos de todos modos: el moderador solo tiene que recargar el reporte.

### jwt-secret

```powershell
cd infra/terraform
terraform apply -var-file="devs.tfvars" -replace="random_password.jwt"
```

Después reinicia la API. Hoy no invalida nada, porque ninguna ruta firma tokens con este secreto, pero debe seguir existiendo: la API no arranca sin él.

### Fuera de Azure

| Llave                                  | Dónde se rota                                                                                | Efecto                                                                                                                                           |
| -------------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Llaves de firma JWT de Supabase        | Supabase → Project Settings → JWT Keys → _Rotate_                                            | La API las descarga sola del JWKS del proyecto; no hay que tocarla. Las sesiones firmadas con la llave anterior dejan de valer cuando la revocas |
| `service_role` de Supabase             | Supabase → Project Settings → API Keys                                                       | Actualiza el `.env` de quien corra las pruebas de integración de la app. La app y el panel no la usan                                            |
| Token de despliegue de Static Web Apps | `az staticwebapp secrets reset-api-key -g rg-friendframe-dev -n stapp-friendframe-dev-0507y` | El CI lo pide de nuevo en cada despliegue con OIDC; no hay que guardarlo en ningún lado                                                          |
| Anon key de Supabase                   | No se rota por filtración: es pública y viaja en la app                                      | —                                                                                                                                                |

---

## 4. Restaurar un backup de Postgres

Azure guarda backups automáticos de los **últimos 7 días** (`backup_retention_days = 7` en `database.tf`) y permite restaurar a cualquier minuto de ese periodo. La restauración **siempre crea un servidor nuevo**: el servidor actual no se toca hasta que tú copies los datos.

1. Elige el momento, en UTC, justo antes del problema (por ejemplo, antes de una migración o de un borrado), y restaura en un servidor temporal:

   ```powershell
   az postgres flexible-server restore -g rg-friendframe-dev `
     --name psql-friendframe-restore `
     --source-server psql-friendframe-dev-0507y `
     --restore-time "2026-12-01T18:00:00Z"
   ```

   Tarda de 10 a 30 minutos. El servidor nuevo tiene los mismos usuarios y contraseñas que el original tenía en ese momento.

2. Da acceso a tu IP en el servidor temporal y conéctate como `ffadmin`, con la contraseña de `db-admin-password` (o la de antes, si la rotaste después de ese momento):

   ```powershell
   $ip = Invoke-RestMethod https://api.ipify.org
   az postgres flexible-server firewall-rule create -g rg-friendframe-dev --server-name psql-friendframe-restore --name restore-temporal --start-ip-address $ip --end-ip-address $ip -o none
   ```

3. Copia lo que necesitas. Hay dos casos:

   **Se perdieron o dañaron algunas filas (lo más común).** Exporta solo esas tablas, revisa el archivo y cárgalo en la base actual:

   ```powershell
   $env:PGPASSWORD = az keyvault secret show --vault-name kv-friendframe-dev0507y --name db-admin-password --query value -o tsv
   pg_dump "host=psql-friendframe-restore.postgres.database.azure.com dbname=friendframe user=ffadmin sslmode=require" `
     --data-only --table=public.reports --file reports.sql
   ```

   Antes de cargarlo, borra en la base actual las filas que vas a reponer, o edita el archivo para que solo inserte las que faltan. Cárgalo con `psql ... -1 -f reports.sql`: `-1` lo corre en una sola transacción, así que si algo falla no se aplica nada.

   **Hay que regresar toda la base.** Exporta todo y ensaya primero en tu Postgres local (opción A del [backend](../backend/README.md#opción-a-todo-local-con-docker)):

   ```powershell
   pg_dump "host=psql-friendframe-restore.postgres.database.azure.com dbname=friendframe user=ffadmin sslmode=require" -Fc --file friendframe.dump
   pg_restore --clean --if-exists --single-transaction -d "postgresql://postgres:postgres@localhost:5434/friendframe" friendframe.dump
   ```

   Si el ensayo termina sin errores, avisa al equipo y repite el `pg_restore` contra `psql-friendframe-dev-0507y`. Con `--single-transaction`, la base queda como estaba si algo falla. Después reinicia la API.

4. Borra el servidor temporal. Cuesta lo mismo que el original mientras exista:

   ```powershell
   az postgres flexible-server delete -g rg-friendframe-dev --name psql-friendframe-restore --yes
   ```

5. Borra los archivos `.sql` y `.dump` de tu laptop: tienen datos de usuarios.

El servidor temporal no lo maneja Terraform. No lo conectes a la API ni lo dejes encendido.

---

## 5. Si se filtra una llave

Una llave filtrada es la que apareció en un commit, un PR, un issue, un chat, una captura de pantalla o un log, aunque lo hayas borrado después.

1. **Rótala de inmediato** con la tabla de la [sección 3](#3-rotar-secretos). Es lo único que la invalida; borrar el mensaje o el commit no basta porque ya pudo copiarse.
2. **Revisa si alguien la usó** desde que se filtró:

   | Llave                            | Dónde mirar                                                                                                              |
   | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
   | Postgres (`app_user`, `ffadmin`) | `moderation_actions` y los cambios recientes en `users` (`account_status`), `user_roles` y `reports`                     |
   | `supabase-moderation-url`        | En Supabase, `hidden_at` y `account_status` que no coincidan con `moderation_actions` de Azure                           |
   | Storage                          | En el portal: Storage → Containers → `media` y `moderation-evidence`, ordenados por fecha. Busca blobs que no reconozcas |
   | Cualquier recurso de Azure       | Registro de actividad: `az monitor activity-log list -g rg-friendframe-dev --offset 7d -o table`                         |
   | Supabase                         | Supabase → Logs → Auth y API                                                                                             |

3. **Limpia el lugar donde apareció.** Si fue un commit, la llave ya no sirve después del paso 1, así que no es necesario reescribir el historial. Agrega la huella a `.gitleaksignore` solo si gitleaks la marca y ya está rotada, con un comentario que lo explique.
4. **Avisa** al equipo y, si se usó, al profesor. Anota qué se filtró, cuándo, dónde, cuándo se rotó y qué encontraste en el paso 2.

Para que no vuelva a pasar, corre gitleaks antes de abrir un PR:

```powershell
gitleaks git . -v
```

Lo que **no** es un secreto y puede estar en el código: la URL y la anon key de Supabase, las URLs de la API y del panel, los nombres de los recursos de Azure y los valores de `backend/.env.docker.example`, que solo funcionan en Docker local.

---

## 6. Conectar el panel con Supabase

La app lee de Supabase y el panel modera en Azure. Para que lo que el panel oculta, suspende o banea desaparezca también en la app, la API llama dos funciones de Supabase (`moderation.set_content_hidden` y `moderation.set_account_status`) con el rol `moderation_sync`, que no puede hacer nada más: no lee tablas ni entra por la API de Supabase.

Si Supabase no responde, la acción del panel falla con `503 MODERATION_SYNC_UNAVAILABLE` y no se aplica en ninguno de los dos lados, así que se puede reintentar sin dejar datos a medias.

Se hace una sola vez, en este orden:

1. **Aplica la migración en Supabase.** Desde `frontend/`, con el proyecto enlazado:

   ```powershell
   npx supabase db push
   ```

   Si no usas la CLI, pega `frontend/supabase/migrations/20261203120000_moderation_sync.sql` en Supabase → SQL Editor, córrelo y después márcalo como aplicado con `npx supabase migration repair --status applied 20261203120000`.

2. **Genera la contraseña** en tu laptop. No la escribas en ningún archivo:

   ```powershell
   $pw = [System.Security.Cryptography.RandomNumberGenerator]::GetHexString(48)
   Set-Clipboard "ALTER ROLE moderation_sync WITH LOGIN PASSWORD '$pw';"
   ```

3. **Activa el rol.** En Supabase → SQL Editor, pega lo que quedó en el portapapeles y córrelo. No guardes la consulta como snippet. Después limpia el portapapeles con `Set-Clipboard " "`.

4. **Guarda la conexión en Key Vault.** En Supabase → Connect → _Session pooler_ copia el host (`aws-…pooler.supabase.com`). El usuario es `moderation_sync.<ref del proyecto>`:

   ```powershell
   $url = "postgresql://moderation_sync.<ref>:$pw@<host del session pooler>:5432/postgres"
   az keyvault secret set --vault-name kv-friendframe-dev0507y -n supabase-moderation-url --value $url --output none
   Remove-Variable pw, url
   ```

5. **Verifica el certificado.** La API valida a Supabase con `backend/certs/supabase-ca.crt` (Supabase → Project Settings → Database → SSL Configuration → _Download certificate_). Es público y va en el repositorio. Si falta, la API no arranca en cuanto exista el secreto.

6. **Reinicia la API** (comando al inicio de este documento). En el log debe dejar de salir `Falta SUPABASE_MODERATION_DATABASE_URL`.

7. **Pruébalo** con cuentas demo: reporta un post desde la app, ocúltalo desde el panel y recarga el feed de la app. Restáuralo desde el panel y debe volver.

Para rotar la contraseña repite los pasos 2 a 4 y reinicia la API.
