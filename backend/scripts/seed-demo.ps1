<#
.SYNOPSIS
  Carga los datos de demo en Postgres y Blob de Azure y prepara el caso en vivo.

.EXAMPLE
  ./scripts/seed-demo.ps1 -Accounts ./scripts/demo-accounts.json

.NOTES
  Necesitas az login y ./scripts/db-access.ps1 open. Se puede correr antes de cada ensayo.
#>
param(
    [Parameter(Mandatory)]
    [string]$Accounts
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true

$Vault  = 'kv-friendframe-dev0507y'
$DbHost = 'psql-friendframe-dev-0507y.postgres.database.azure.com'

$accountsPath = (Resolve-Path $Accounts).Path
$secret = { param($name) az keyvault secret show --vault-name $Vault --name $name --query value -o tsv }
$encoded = [Uri]::EscapeDataString((& $secret 'db-admin-password'))

try {
    $env:MIGRATION_DATABASE_URL = "postgresql://ffadmin:$encoded@${DbHost}:5432/friendframe?sslmode=verify-full"
    $env:DATABASE_URL = & $secret 'database-url'
    $env:BLOB_CONNECTION_STRING = & $secret 'blob-connection-string'
    Push-Location (Join-Path $PSScriptRoot '..')
    npm run seed:demo -- --accounts $accountsPath
}
finally {
    Pop-Location
    Remove-Item Env:MIGRATION_DATABASE_URL, Env:DATABASE_URL, Env:BLOB_CONNECTION_STRING -ErrorAction SilentlyContinue
    Remove-Variable encoded -ErrorAction SilentlyContinue
}
