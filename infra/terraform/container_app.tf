resource "random_password" "jwt" {
  length           = 64
  override_special = "_-"
}

data "azurerm_user_assigned_identity" "api" {
  name                = "id-friendframe-api"
  resource_group_name = data.azurerm_resource_group.main.name
}

resource "azurerm_container_app_environment" "main" {
  count = var.enable_api ? 1 : 0

  name                = "cae-${local.name}"
  location            = data.azurerm_resource_group.main.location
  resource_group_name = data.azurerm_resource_group.main.name
  tags                = local.tags
}

resource "azurerm_container_app" "api" {
  count = var.enable_api ? 1 : 0

  name                         = "ca-${local.name}-api"
  container_app_environment_id = azurerm_container_app_environment.main[0].id
  resource_group_name          = data.azurerm_resource_group.main.name
  revision_mode                = "Single"
  tags                         = local.tags

  identity {
    type         = "UserAssigned"
    identity_ids = [data.azurerm_user_assigned_identity.api.id]
  }

  secret {
    name                = "database-url"
    key_vault_secret_id = azurerm_key_vault_secret.database_url[0].versionless_id
    identity            = data.azurerm_user_assigned_identity.api.id
  }
  secret {
    name                = "blob-connection-string"
    key_vault_secret_id = azurerm_key_vault_secret.blob_connection_string.versionless_id
    identity            = data.azurerm_user_assigned_identity.api.id
  }
  secret {
    name                = "jwt-secret"
    key_vault_secret_id = azurerm_key_vault_secret.jwt_secret.versionless_id
    identity            = data.azurerm_user_assigned_identity.api.id
  }

  ingress {
    external_enabled = true
    target_port      = 3000
    transport        = "auto"
    traffic_weight {
      latest_revision = true
      percentage      = 100
    }
  }

  template {
    min_replicas = 0
    max_replicas = 1

    container {
      name   = "api"
      image  = var.api_image
      cpu    = 0.25
      memory = "0.5Gi"

      env {
        name  = "NODE_ENV"
        value = "production"
      }
      env {
        name  = "PORT"
        value = "3000"
      }
      env {
        name  = "CORS_ORIGINS"
        value = "https://${azurerm_static_web_app.main.default_host_name}"
      }
      env {
        name        = "DATABASE_URL"
        secret_name = "database-url"
      }
      env {
        name        = "BLOB_CONNECTION_STRING"
        secret_name = "blob-connection-string"
      }
      env {
        name        = "JWT_SECRET"
        secret_name = "jwt-secret"
      }
    }
  }

  lifecycle {
    ignore_changes = [template[0].container[0].image]
  }
}
