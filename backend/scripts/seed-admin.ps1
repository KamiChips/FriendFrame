<#
.SYNOPSIS
  Asigna el rol admin o moderator en Postgres de Azure, como ffadmin.
  Con -UserId y -Username registra primero en Azure a una cuenta creada en la app.

.EXAMPLE
  ./scripts/seed-admin.ps1 -Email persona@ejemplo.com

.EXAMPLE
  ./scripts/seed-admin.ps1 -Email persona@ejemplo.com -Role moderator -UserId <uid-de-supabase> -Username persona

.NOTES
  Necesitas az login y ./scripts/db-access.ps1 open.
#>
param(
    [Parameter(Mandatory)]
    [string]$Email,

    [ValidateSet('admin', 'moderator')]
    [string]$Role = 'admin',

    [string]$UserId,
    [string]$Username,
    [string]$FullName
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true

$Vault  = 'kv-friendframe-dev0507y'
$DbHost = 'psql-friendframe-dev-0507y.postgres.database.azure.com'

$arguments = @('--email', $Email, '--role', $Role)
if ($UserId)   { $arguments += @('--id', $UserId) }
if ($Username) { $arguments += @('--username', $Username) }
if ($FullName) { $arguments += @('--name', $FullName) }

$password = az keyvault secret show --vault-name $Vault --name db-admin-password --query value -o tsv
$encoded  = [Uri]::EscapeDataString($password)

try {
    $env:MIGRATION_DATABASE_URL = "postgresql://ffadmin:$encoded@${DbHost}:5432/friendframe?sslmode=verify-full"
    Push-Location (Join-Path $PSScriptRoot '..')
    npm run seed:admin -- @arguments
}
finally {
    Pop-Location
    Remove-Item Env:MIGRATION_DATABASE_URL -ErrorAction SilentlyContinue
}
