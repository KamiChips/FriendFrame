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

variable "api_image" {
  type        = string
  default     = "ghcr.io/kamichips/friendframe-api:latest"
  description = "Imagen con la que se CREA la Container App. Despues los despliegues los hace el CI (.github/workflows/backend.yml); Terraform ignora cambios de imagen"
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
  default     = true
  description = "Crea (true) o destruye (false) la API en Azure Container Apps (plan Consumption, escala a cero: ~0 USD/mes). La imagen ghcr.io/kamichips/friendframe-api debe existir antes de encenderla"

  validation {
    condition     = !var.enable_api || var.enable_database
    error_message = "enable_api = true necesita enable_database = true: la API usa el secreto database-url, que solo existe con la base de datos encendida."
  }
}

variable "supabase_url" {
  type        = string
  default     = "https://qhrdaltkmfhrphopymaf.supabase.co"
  description = "URL pública del proyecto Supabase. La API descarga de aquí las llaves (JWKS) para verificar los tokens de la app y del panel"

  validation {
    condition     = startswith(var.supabase_url, "https://")
    error_message = "supabase_url debe empezar con https://"
  }
}

variable "supabase_anon_key" {
  type        = string
  default     = "sb_publishable_owhFS4fOTCuvKc6h0aKSGg_Ga1QB-kj"
  description = "Clave anónima para acceder al proyecto Supabase"
  validation {
    condition     = startswith(var.supabase_anon_key, "sb_publishable_") || startswith(var.supabase_anon_key, "eyJ")
    error_message = "supabase_anon_key debe tener al menos 20 caracteres"
  }
}