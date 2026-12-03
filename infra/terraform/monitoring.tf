resource "azurerm_log_analytics_workspace" "main" {
  count = var.enable_api ? 1 : 0

  name                = "log-${local.name}"
  resource_group_name = data.azurerm_resource_group.main.name
  location            = data.azurerm_resource_group.main.location
  sku                 = "PerGB2018"
  retention_in_days   = 30
  tags                = local.tags
}

resource "azurerm_application_insights" "main" {
  count = var.enable_api ? 1 : 0

  name                = "appi-${local.name}"
  resource_group_name = data.azurerm_resource_group.main.name
  location            = data.azurerm_resource_group.main.location
  workspace_id        = azurerm_log_analytics_workspace.main[0].id
  application_type    = "web"
  tags                = local.tags
}

resource "azurerm_application_insights_standard_web_test" "main" {
  count = var.enable_api ? 1 : 0

  name                    = "webtest-${local.name}-health"
  resource_group_name     = data.azurerm_resource_group.main.name
  location                = data.azurerm_resource_group.main.location
  application_insights_id = azurerm_application_insights.main[0].id
  geo_locations           = ["us-va-ash-azr", "us-tx-sn1-azr", "us-il-ch1-azr"]
  frequency               = 300
  timeout                 = 60
  enabled                 = true
  retry_enabled           = true
  tags                    = local.tags

  request {
    url = "https://${azurerm_container_app.api[0].ingress[0].fqdn}/health"
  }

  validation_rules {
    expected_status_code = 200
  }
}

resource "azurerm_monitor_action_group" "main" {
  count = var.enable_api ? 1 : 0

  name                = "ag-${local.name}"
  resource_group_name = data.azurerm_resource_group.main.name
  short_name          = "friendframe"
  tags                = local.tags

  dynamic "email_receiver" {
    for_each = var.contact_emails
    content {
      name                    = email_receiver.key
      email_address           = email_receiver.value
      use_common_alert_schema = true
    }
  }
}

resource "azurerm_monitor_metric_alert" "health" {
  count = var.enable_api ? 1 : 0

  name                = "alert-${local.name}-health"
  resource_group_name = data.azurerm_resource_group.main.name
  description         = "La API no responde /health desde al menos 2 regiones: revisa Postgres, Blob y los logs del Container App."
  severity            = 1
  scopes = [
    azurerm_application_insights_standard_web_test.main[0].id,
    azurerm_application_insights.main[0].id,
  ]
  tags = local.tags

  application_insights_web_test_location_availability_criteria {
    web_test_id           = azurerm_application_insights_standard_web_test.main[0].id
    component_id          = azurerm_application_insights.main[0].id
    failed_location_count = 2
  }

  action {
    action_group_id = azurerm_monitor_action_group.main[0].id
  }
}

resource "azurerm_monitor_metric_alert" "server_errors" {
  count = var.enable_api ? 1 : 0

  name                = "alert-${local.name}-5xx"
  resource_group_name = data.azurerm_resource_group.main.name
  description         = "La API respondió más de 5 errores 5xx en 5 minutos: revisa los logs del Container App, Postgres y Blob."
  severity            = 2
  scopes              = [azurerm_container_app.api[0].id]
  frequency           = "PT1M"
  window_size         = "PT5M"
  tags                = local.tags

  criteria {
    metric_namespace = "Microsoft.App/containerApps"
    metric_name      = "Requests"
    aggregation      = "Total"
    operator         = "GreaterThan"
    threshold        = 5

    dimension {
      name     = "statusCodeCategory"
      operator = "Include"
      values   = ["5xx"]
    }
  }

  action {
    action_group_id = azurerm_monitor_action_group.main[0].id
  }
}
