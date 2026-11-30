<#
.SYNOPSIS
  Abre o cierra el firewall de Postgres (Azure) para TU IP actual.

.EXAMPLE
  ./scripts/db-access.ps1 open     # antes de trabajar
  ./scripts/db-access.ps1 close    # al terminar (¡no lo olvides!)
  ./scripts/db-access.ps1 status   # ver qué reglas hay

.NOTES
  Necesitas "az login" y el rol Contributor en rg-friendframe-dev.
  La regla se llama temp-<tu usuario>; Terraform no la administra, así que no
  choca con el CI. Tu IP de casa cambia: si deja de conectar, vuelve a abrir.
#>
param(
    [Parameter(Mandatory)]
    [ValidateSet('open', 'close', 'status')]
    [string]$Action
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true

$ResourceGroup = 'rg-friendframe-dev'
$Server        = 'psql-friendframe-dev-0507y'
$RuleName      = "temp-$($env:USERNAME.ToLower())" -replace '[^a-z0-9-]', '-'

switch ($Action) {
    'open' {
        $ip = (Invoke-RestMethod 'https://api.ipify.org').Trim()
        Write-Host "Abriendo Postgres para $ip (regla $RuleName)..."
        az postgres flexible-server firewall-rule create --resource-group $ResourceGroup `
            --server-name $Server --name $RuleName `
            --start-ip-address $ip --end-ip-address $ip -o none
        Write-Host 'Listo. Al terminar corre: ./scripts/db-access.ps1 close'
    }
    'close' {
        Write-Host "Cerrando la regla $RuleName..."
        az postgres flexible-server firewall-rule delete --resource-group $ResourceGroup `
            --server-name $Server --name $RuleName --yes -o none
        Write-Host 'Listo.'
    }
    'status' {
        az postgres flexible-server firewall-rule list --resource-group $ResourceGroup `
            --server-name $Server --query '[].{regla:name, desde:startIpAddress, hasta:endIpAddress}' -o table
    }
}
