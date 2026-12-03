# Demo del panel de moderación

Guion de unos 5 minutos, cómo preparar los datos y qué hacer si algo falla. La meta de F4-11: completar el guion **dos veces seguidas** sin errores ni pasos improvisados.

## Qué se cuenta

Ana reporta un post ofensivo de Bruno. Bruno lo borra para que no lo sancionen. La moderadora abre el reporte, ve la evidencia que se guardó al reportar, toma el caso y suspende a Bruno 3 días. En el teléfono de Bruno aparece la pantalla de sanción. Todo queda en la bitácora, que nadie puede editar ni borrar.

## Preparación (una sola vez)

1. **La rama con el panel debe estar en `main`.** El despliegue de la API y las migraciones de Azure solo corren al hacer merge. Comprueba que la API ya tiene las rutas nuevas: `https://<API>/me/status` sin token debe responder `401`, no `404`.
2. **Crea tres cuentas de demo en la app**, desde la pantalla de registro, con correos del equipo que tengan "demo" en el nombre (por ejemplo `tunombre+demo.ana@gmail.com`). El script rechaza correos sin "demo" para que nunca salga una cuenta real en pantalla.

   | Papel      | Quién la usa en la demo                         |
   | ---------- | ----------------------------------------------- |
   | Moderadora | Inicia sesión en el panel                       |
   | Ana        | Es quien reporta; no hace falta abrir su sesión |
   | Bruno      | Inicia sesión en el teléfono o emulador         |

3. **Copia los ids.** En Supabase → Authentication → Users, copia el _UID_ de cada cuenta y llena `backend/scripts/demo-accounts.json` a partir de `demo-accounts.example.json`. Ese archivo no se sube a Git.
4. **Instala en el teléfono de Bruno** una build de la app que tenga `extra.apiUrl` (en `frontend/app.json`), para que pueda consultar su estado en la API de Azure.

## Antes de cada ensayo

```powershell
cd backend
./scripts/db-access.ps1 open
./scripts/seed-demo.ps1 -Accounts ./scripts/demo-accounts.json
./scripts/db-access.ps1 close
```

El script se puede correr cuantas veces quieras. En cada corrida:

- Crea o reinicia 9 usuarios de demo: las 3 cuentas y 6 personas ficticias. La moderadora queda como **admin** y Ana y Bruno quedan **activos**.
- La primera vez crea 10 reportes ya resueltos en las últimas 7 semanas, para que el dashboard tenga historial. Una persona queda suspendida y otra baneada.
- Deja 3 reportes pendientes en la cola.
- Crea un caso en vivo nuevo: el post de Bruno, el reporte de Ana con su evidencia guardada en el Blob, y el post ya borrado. Al final imprime la ruta del caso (`/reports/<id>`).

La bitácora conserva las acciones de los ensayos anteriores. Es a propósito: es la misma garantía que se muestra en la demo.

**Dos minutos antes de presentar**, abre `https://<API>/health`. La API escala a cero y el primer arranque tarda unos segundos; así no ocurre frente al público.

## Guion (5 minutos)

| Tiempo      | Pantalla                     | Qué hacer                                                                                                         | Qué decir                                                                                                                                       |
| ----------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| 0:00 – 0:40 | Portal de Azure              | Mostrar el resource group `rg-friendframe-dev` con Static Web App, Container App, PostgreSQL, Storage y Key Vault | Panel y API en Azure; secretos en Key Vault, sin contraseñas en el código                                                                       |
| 0:40 – 1:20 | Panel → Dashboard            | Iniciar sesión como la moderadora                                                                                 | Reportes abiertos, resueltos por semana, motivos, cuentas sancionadas y tiempo promedio de resolución                                           |
| 1:20 – 2:00 | Reports                      | Abrir la cola y el reporte de `@ana_demo` sobre `@bruno_demo`                                                     | La cola se actualiza sola; los filtros viven en la URL                                                                                          |
| 2:00 – 2:50 | Detalle del reporte          | Señalar "Deleted by author", el texto y la imagen de la evidencia                                                 | Bruno borró el post, pero la evidencia se guardó al reportar, en un contenedor inmutable; la imagen se ve con un enlace que vence en 15 minutos |
| 2:50 – 3:30 | Detalle del reporte          | **Take case** → **Suspend author** → **3 days** → **Apply suspension** → **Suspend**                              | Solo quien tomó el caso puede resolverlo; la API valida rol y estado en cada paso                                                               |
| 3:30 – 4:10 | Teléfono de Bruno            | Mandar la app a segundo plano y volver a abrirla                                                                  | La app consulta `/me/status` al volver y muestra la pantalla de suspensión con la fecha de fin                                                  |
| 4:10 – 4:40 | Panel → Audit log            | Mostrar `claim`, `view_evidence` y `suspend` de la moderadora                                                     | Cada vista de evidencia y cada sanción queda registrada; la tabla no permite editar ni borrar                                                   |
| 4:40 – 5:00 | Panel → Users → `bruno_demo` | Mostrar la sanción activa y el historial                                                                          | Cierre: seguridad (OWASP, CSP, RLS), monitoreo con alertas por correo                                                                           |

No muestres la notificación de Ana: la app todavía lee las notificaciones de Supabase, y la de moderación vive en Azure.

## Si algo falla

| Falla                                  | Qué hacer                                                                                                     |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| El panel tarda o marca error al cargar | Recarga una vez; si sigue, revisa `/health` y pasa al video                                                   |
| La cola no muestra el caso de Ana      | Corre otra vez `seed-demo.ps1` y abre la ruta que imprime                                                     |
| "Take case" dice que ya está tomado    | Un ensayo anterior lo dejó en revisión: corre `seed-demo.ps1` para tener un caso nuevo                        |
| La app de Bruno no muestra la sanción  | Cierra la app por completo y vuelve a abrirla; si sigue, muestra la respuesta `ACCOUNT_SUSPENDED` en el video |
| Sin red                                | **Plan B:** el video del flujo completo (ver abajo)                                                           |

## Pendientes del equipo

- [ ] Grabar el video del guion completo, panel y teléfono, como plan B. Guárdalo fuera del repo.
- [ ] Capturas del portal de Azure: resource group, Static Web App, Container App, PostgreSQL, Storage y Key Vault (sin abrir ningún secreto).
- [ ] Ensayo 1 y ensayo 2 seguidos, cronometrados:

| Ensayo | Fecha | Duración | Errores o pasos improvisados |
| ------ | ----- | -------- | ---------------------------- |
| 1      |       |          |                              |
| 2      |       |          |                              |

## Seguridad

- Solo cuentas de demo en pantalla: el panel muestra usernames, y los de demo terminan en `_demo`.
- No abras Key Vault ni el `.env` durante la presentación.
- Cierra el firewall de Postgres (`db-access.ps1 close`) después de cargar los datos.
