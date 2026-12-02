<#
.SYNOPSIS
  Asigna el rol admin a un usuario existente en Postgres de Azure, como ffadmin.

.EXAMPLE
  ./scripts/seed-admin.ps1 -Email persona@ejemplo.com

.NOTES
  Necesitas az login y ./scripts/db-access.ps1 open.
#>
param(
    [Parameter(Mandatory)]
    [string]$Email
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true

$Vault  = 'kv-friendframe-dev0507y'
$DbHost = 'psql-friendframe-dev-0507y.postgres.database.azure.com'

$password = az keyvault secret show --vault-name $Vault --name db-admin-password --query value -o tsv
$encoded  = [Uri]::EscapeDataString($password)

try {
    $env:MIGRATION_DATABASE_URL = "postgresql://ffadmin:$encoded@${DbHost}:5432/friendframe?sslmode=verify-full"
    Push-Location (Join-Path $PSScriptRoot '..')
    npm run seed:admin -- --email $Email
}
finally {
    Pop-Location
    Remove-Item Env:MIGRATION_DATABASE_URL -ErrorAction SilentlyContinue
}
