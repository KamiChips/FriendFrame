<#
.SYNOPSIS
  Migra el schema public y/o los datos de Supabase a Azure PostgreSQL (F0-04).

.DESCRIPTION
  -Mode full : base de Azure VACÍA → crea schema, compatibilidad auth, permisos y copia datos.
  -Mode data : el schema ya existe → vacía las 14 tablas de Supabase y vuelve a copiar los datos.
               Es el modo para refrescar Azure mientras la app siga escribiendo en Supabase.

  Requisitos:
    - psql y pg_dump en el PATH.
    - az login, con acceso a Key Vault y rol Contributor en rg-friendframe-dev.
    - infra/sql/001_app_users.sql ya aplicado (una sola vez, crea app_user).

  Seguridad:
    - El dump de datos vive solo en .migration/ (en .gitignore) y se borra al terminar,
      aunque el script falle.
    - Las contraseñas solo viven en $env:PGPASSWORD durante cada comando.
    - El firewall se abre al inicio y se cierra al final.

.EXAMPLE
  ./infra/sql/migrate-from-supabase.ps1 -Mode data -SupabaseUrl "postgresql://postgres.<ref>@aws-0-<region>.pooler.supabase.com:5432/postgres"
#>
param(
    [Parameter(Mandatory)]
    [ValidateSet('full', 'data')]
    [string]$Mode,

    # Cadena del Session pooler de Supabase SIN la contraseña.
    [Parameter(Mandatory)]
    [string]$SupabaseUrl
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true

$Root     = (Resolve-Path "$PSScriptRoot/../..").Path
$SqlDir   = $PSScriptRoot
$Work     = Join-Path $Root '.migration'
$DataFile = Join-Path $Work 'data.sql'
$Azure    = 'host=psql-friendframe-dev-0507y.postgres.database.azure.com dbname=friendframe user=ffadmin sslmode=require'

# Solo las tablas que vienen de Supabase. Tablas nuevas que solo existan en Azure
# (p. ej. las de moderación) NO van aquí, para que el modo data no las borre.
$Tables = @(
    'blocks', 'chat', 'chat_members', 'comments', 'device_tokens',
    'email_verification_retries', 'follows', 'fragments', 'likes',
    'messages', 'notifications', 'posts', 'shares', 'users'
)

# Si psql/pg_dump no están en el PATH, usa la versión más nueva instalada
# en C:\Program Files\PostgreSQL\<versión>\bin.
if (-not (Get-Command pg_dump -ErrorAction SilentlyContinue)) {
    $pgBin = Get-ChildItem 'C:\Program Files\PostgreSQL' -Directory -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -match '^\d+$' -and (Test-Path (Join-Path $_.FullName 'bin\pg_dump.exe')) } |
        Sort-Object { [int]$_.Name } -Descending |
        Select-Object -First 1
    if (-not $pgBin) {
        throw 'No encontré pg_dump. Instala PostgreSQL (cliente) o agrega su carpeta bin al PATH.'
    }
    $env:Path = "$(Join-Path $pgBin.FullName 'bin');$env:Path"
    Write-Host "Usando herramientas de PostgreSQL $($pgBin.Name)"
}

# Corre psql o pg_dump con la contraseña solo durante ese comando.
function Invoke-Pg {
    param(
        [Parameter(Mandatory)][ValidateSet('psql', 'pg_dump')][string]$Tool,
        [Parameter(Mandatory)][string]$Conn,
        [Parameter(Mandatory)][string]$Password,
        [string[]]$PgArgs = @()
    )
    $env:PGPASSWORD = $Password
    try {
        if ($Tool -eq 'psql') {
            & psql $Conn -v ON_ERROR_STOP=1 @PgArgs
        } else {
            & pg_dump $Conn @PgArgs
        }
    } finally {
        Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
    }
}

function Write-Step([string]$Text) { Write-Host "`n==> $Text" -ForegroundColor Cyan }

# --- Contraseñas -------------------------------------------------------------
Write-Step 'Leyendo contraseñas'
$AzurePass = az keyvault secret show --vault-name kv-friendframe-dev0507y `
    --name db-admin-password --query value -o tsv
$SupabasePass = [Net.NetworkCredential]::new('', (Read-Host 'Password de la base de Supabase' -AsSecureString)).Password

New-Item -ItemType Directory -Force $Work | Out-Null

Write-Step 'Abriendo firewall de Postgres para tu IP'
& (Join-Path $Root 'backend/scripts/db-access.ps1') open

try {
    if ($Mode -eq 'full') {
        # --- Protección: full solo sobre una base vacía ----------------------
        Write-Step 'Verificando que Azure no tenga tablas en public'
        $existing = Invoke-Pg -Tool psql -Conn $Azure -Password $AzurePass -PgArgs @(
            '-tA', '-c', "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'"
        )
        if ([int]"$existing".Trim() -ne 0) {
            throw "Azure ya tiene $("$existing".Trim()) tablas en public. Usa -Mode data para refrescar los datos."
        }

        # --- Schema -----------------------------------------------------------
        $SchemaFile      = Join-Path $Work 'schema.sql'
        $SchemaAzureFile = Join-Path $Work 'schema.azure.sql'

        Write-Step 'Dump del schema public desde Supabase'
        Invoke-Pg -Tool pg_dump -Conn $SupabaseUrl -Password $SupabasePass -PgArgs @(
            '--schema=public', '--schema-only', '--no-owner', '--no-privileges', '-f', $SchemaFile
        )

        Write-Step 'Quitando CREATE SCHEMA / COMMENT ON SCHEMA public'
        $lines = Get-Content $SchemaFile -Encoding UTF8 |
            Where-Object { $_ -notmatch '^(CREATE SCHEMA public|COMMENT ON SCHEMA public)' }
        [IO.File]::WriteAllLines($SchemaAzureFile, $lines)   # UTF-8 sin BOM

        Write-Step '002: compatibilidad auth (schema auth, auth.uid(), anon)'
        Invoke-Pg -Tool psql -Conn $Azure -Password $AzurePass -PgArgs @(
            '-f', (Join-Path $SqlDir '002_supabase_compat.sql')
        )

        Write-Step 'Restaurando schema en Azure'
        Invoke-Pg -Tool psql -Conn $Azure -Password $AzurePass -PgArgs @(
            '--single-transaction', '-f', $SchemaAzureFile
        )

        Write-Step '003: quitando funciones de auth.users'
        Invoke-Pg -Tool psql -Conn $Azure -Password $AzurePass -PgArgs @(
            '-f', (Join-Path $SqlDir '003_drop_supabase_auth_triggers.sql')
        )

        Write-Step '004: permisos'
        Invoke-Pg -Tool psql -Conn $Azure -Password $AzurePass -PgArgs @(
            '-f', (Join-Path $SqlDir '004_grants.sql')
        )
    }

    # --- Datos (ambos modos) ---------------------------------------------------
    Write-Step 'Dump de datos desde Supabase'
    Invoke-Pg -Tool pg_dump -Conn $SupabaseUrl -Password $SupabasePass -PgArgs @(
        '--schema=public', '--data-only', '--no-owner', '--no-privileges', '-f', $DataFile
    )

    # TRUNCATE + restore en una sola transacción: si el restore falla, el
    # TRUNCATE se deshace y Azure conserva los datos anteriores.
    # Sin CASCADE a propósito: si una tabla propia de Azure apunta a estas,
    # el TRUNCATE truena en vez de borrarla en silencio.
    $truncate = 'TRUNCATE ' + (($Tables | ForEach-Object { "public.$_" }) -join ', ') + ';'

    Write-Step 'Restaurando datos en Azure (TRUNCATE + COPY en una transacción)'
    Invoke-Pg -Tool psql -Conn $Azure -Password $AzurePass -PgArgs @(
        '--single-transaction', '-c', $truncate, '-f', $DataFile
    )

    # --- Verificación: conteos iguales en las 14 tablas -------------------------
    $CountsSql      = Join-Path $SqlDir 'check_row_counts.sql'
    $CountsSupabase = Join-Path $Work 'counts_supabase.txt'
    $CountsAzure    = Join-Path $Work 'counts_azure.txt'

    Write-Step 'Comparando conteos de filas'
    # -tA: solo "tabla|filas", sin encabezado ni pie (no depende del idioma de psql).
    Invoke-Pg -Tool psql -Conn $SupabaseUrl -Password $SupabasePass -PgArgs @('-tA', '-f', $CountsSql, '-o', $CountsSupabase)
    Invoke-Pg -Tool psql -Conn $Azure       -Password $AzurePass    -PgArgs @('-tA', '-f', $CountsSql, '-o', $CountsAzure)

    $diff = Compare-Object (Get-Content $CountsSupabase) (Get-Content $CountsAzure)
    if ($diff) {
        $diff | Format-Table -AutoSize | Out-Host
        throw 'Los conteos no coinciden (<= Supabase, => Azure). ¿La app escribió durante la migración?'
    }
    Get-Content $CountsAzure | Out-Host

    Write-Step 'Migración terminada'
}
finally {
    Write-Step 'Limpieza'
    Remove-Item $DataFile -ErrorAction SilentlyContinue
    & (Join-Path $Root 'backend/scripts/db-access.ps1') close
    $AzurePass = $null
    $SupabasePass = $null
}
