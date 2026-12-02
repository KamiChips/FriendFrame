<#
.SYNOPSIS
  Corre las migraciones de backend/migrations contra Postgres de Azure como ffadmin.

.EXAMPLE
  ./scripts/migrate.ps1 up --dry-run   # muestra el SQL sin ejecutarlo
  ./scripts/migrate.ps1 up
  ./scripts/migrate.ps1 down           # revierte solo la última

.NOTES
  Necesitas az login y ./scripts/db-access.ps1 open. La base es compartida: avisa al equipo antes.
#>
param(
    [Parameter(Mandatory, Position = 0)]
    [ValidateSet('up', 'down', 'redo')]
    [string]$Direction,

    [Parameter(ValueFromRemainingArguments)]
    [string[]]$Rest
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
    npm run migrate -- $Direction @Rest
}
finally {
    Pop-Location
    Remove-Item Env:MIGRATION_DATABASE_URL -ErrorAction SilentlyContinue
}
