resource "random_password" "db_admin" {
  length           = 32
  override_special = "_-"
  min_lower        = 2
  min_upper        = 2
  min_numeric      = 2
}

resource "random_password" "db_app" {
  length           = 32
  override_special = "_-"
  min_lower        = 2
  min_upper        = 2
  min_numeric      = 2
}

resource "azurerm_postgresql_flexible_server" "main" {
  # Interruptor: solo existe si enable_database = true (ver variables.tf)
  count = var.enable_database ? 1 : 0

  name                   = "psql-${local.name}-${random_string.suffix.result}"
  resource_group_name    = data.azurerm_resource_group.main.name
  location               = data.azurerm_resource_group.main.location
  version                = "17"
  administrator_login    = "ffadmin"
  administrator_password = random_password.db_admin.result

  storage_mb = 32768

  sku_name                      = "B_Standard_B1ms"
  backup_retention_days         = 7
  geo_redundant_backup_enabled  = false
  auto_grow_enabled             = false
  public_network_access_enabled = true

  authentication {
    active_directory_auth_enabled = false
    password_auth_enabled         = true
  }

  tags = local.tags
  lifecycle {
    ignore_changes = [
      zone,
    ]
    prevent_destroy = true
  }
}

resource "azurerm_postgresql_flexible_server_database" "friendframe" {
  # Interruptor: solo existe si enable_database = true (ver variables.tf)
  count = var.enable_database ? 1 : 0

  server_id = azurerm_postgresql_flexible_server.main[0].id
  name      = "friendframe"
  charset   = "UTF8"
  collation = "en_US.utf8"
  lifecycle {
    prevent_destroy = true
  }
}

resource "azurerm_postgresql_flexible_server_configuration" "extensions" {
  # Interruptor: solo existe si enable_database = true (ver variables.tf)
  count = var.enable_database ? 1 : 0

  server_id = azurerm_postgresql_flexible_server.main[0].id
  name      = "azure.extensions"
  value     = "PG_STAT_STATEMENTS,PGCRYPTO,UUID-OSSP"
}

resource "azurerm_postgresql_flexible_server_configuration" "require_ssl" {
  # Interruptor: solo existe si enable_database = true (ver variables.tf)
  count = var.enable_database ? 1 : 0

  server_id = azurerm_postgresql_flexible_server.main[0].id
  name      = "require_secure_transport"
  value     = "ON"
}

resource "azurerm_postgresql_flexible_server_firewall_rule" "devs" {
  # Interruptor con for_each: mapa vacío = 0 reglas
  for_each         = var.enable_database ? var.allowed_ips : {}
  name             = "dev-${each.key}"
  server_id        = azurerm_postgresql_flexible_server.main[0].id
  start_ip_address = each.value
  end_ip_address   = each.value
}

# La API corre en Container Apps "Express", que NO tiene IPs de salida fijas
# (outbound_ip_addresses = []). La unica forma de que llegue a Postgres es la regla
# especial 0.0.0.0, que permite conexiones desde servicios de Azure.
# RIESGO ACEPTADO por las restricciones de Azure for Students: cualquier recurso de
# Azure puede INTENTAR conectarse. Siguen protegiendo: contraseña aleatoria de 32
# caracteres (solo en Key Vault), TLS obligatorio (require_secure_transport) y
# app_user con minimo privilegio. Desde fuera de Azure sigue bloqueado.
resource "azurerm_postgresql_flexible_server_firewall_rule" "azure_services" {
  # Necesita las dos: la regla es para la API y vive en Postgres
  count = var.enable_api && var.enable_database ? 1 : 0

  name             = "AllowAzureServices"
  server_id        = azurerm_postgresql_flexible_server.main[0].id
  start_ip_address = "0.0.0.0"
  end_ip_address   = "0.0.0.0"
}
