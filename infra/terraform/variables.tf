variable "prefix" {
  type        = string
  default     = "friendframe"
  description = "Prefix for all resources"
}

variable "environment" {
  type        = string
  default     = "dev"
  description = "Environment for all resources"
}

variable "location" {
  type        = string
  default     = "centralus"
  description = "Location for all resources"

  validation {
    condition     = contains(["centralus", "mexicocentral", "canadacentral", "chilecentral", "westus3"], var.location)
    error_message = "Location must be one of: centralus, mexicocentral, canadacentral, chilecentral, westus2"
  }
}

variable "allowed_ips" {
  description = "Team' IPs allowed to connect to Postgres"
  type        = map(string)
  default     = {}
}

variable "node_version" {
  type        = string
  default     = "24-lts"
  description = "Node version for the web app"
}

variable "amount" {
  type        = number
  default     = 40
  description = "Mensual amount for student suscription"
}

variable "contact_emails" {
  type        = map(string)
  default     = {}
  description = "Contact email for azure budget notification"
}

variable "enable_database" {
  type        = bool
  default     = true
  description = "Crea (true) o destruye (false) Postgres y lo que depende de el (~17 USD/mes). OJO: Postgres tiene prevent_destroy; con datos, poner false hace fallar el plan a proposito"
}

variable "enable_api" {
  type        = bool
  default     = false
  description = "Crea (true) o destruye (false) el App Service de la API (~13 USD/mes). En false hasta que Azure apruebe la cuota de App Service B1 (la suscripcion tiene limite 0)"

  validation {
    condition     = !var.enable_api || var.enable_database
    error_message = "enable_api = true necesita enable_database = true: la API usa el secreto database-url, que solo existe con la base de datos encendida."
  }
}