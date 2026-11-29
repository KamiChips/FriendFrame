output "resource_group_name" {
  value       = data.azurerm_resource_group.main.name
  description = "The name of the resource group created by this Terraform configuration."
}

output "resource_group_id" {
  value       = data.azurerm_resource_group.main.id
  description = "The ID of the resource group created by this Terraform configuration."
}

output "db_host" {
  # Interruptor en un output: null = el output no aparece
  value       = var.enable_database ? azurerm_postgresql_flexible_server.main[0].fqdn : null
  description = "The servers fqdn"
}

output "api_url" {
  value       = var.enable_api ? "https://${azurerm_container_app.api[0].ingress[0].fqdn}" : null
  description = "API URL"
}

output "panel_url" {
  value       = "https://${azurerm_static_web_app.main.default_host_name}"
  description = "Frontend"
}
