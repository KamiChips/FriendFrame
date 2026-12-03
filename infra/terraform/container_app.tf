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

  lifecycle {
    # El entorno "Express" agrega su propio perfil "Consumption" (ver arriba).
    ignore_changes = [workload_profile]
  }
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

  # Secretos: el entorno de esta suscripcion es "Express", que NO permite
  # referencias a Key Vault en la configuracion (ExpressKeyVaultSecretsNotSupported).
  # La API los lee ella misma al arrancar (backend/src/config/key-vault.ts) con la
  # identidad de arriba (rol Key Vault Secrets User). Ningun valor queda aqui.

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
        name  = "SUPABASE_URL"
        value = var.supabase_url
      }
      env {
        name  = "KEY_VAULT_URL"
        value = azurerm_key_vault.main.vault_uri
      }
      env {
        name  = "AZURE_CLIENT_ID" # cual identidad usar para leer Key Vault
        value = data.azurerm_user_assigned_identity.api.client_id
      }

      env {
        name  = "SUPABASE_ANON_KEY"
        value = var.supabase_anon_key
      }
    }
  }

  # La API lee database-url al arrancar: el secreto debe existir antes que la app.
  depends_on = [azurerm_key_vault_secret.database_url]

  lifecycle {
    ignore_changes = [
      # La imagen la cambia el CI en cada despliegue; Terraform no debe revertirla.
      template[0].container[0].image,
      # Valores que el entorno "Express" pone por su cuenta. Sin esto, cada plan
      # querria quitarlos y Azure los volveria a poner (drift permanente).
      workload_profile_name,
      ingress[0].transport,
      ingress[0].traffic_weight,
      template[0].cooldown_period_in_seconds,
      template[0].polling_interval_in_seconds,
      template[0].http_scale_rule,
    ]
  }
}
