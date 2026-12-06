variable "project_id" { type = string }
variable "region" {
  type    = string
  default = "asia-northeast1"
}
variable "database_tier" {
  type    = string
  default = "db-custom-1-3840"
}
variable "database_availability" {
  type    = string
  default = "REGIONAL"
  validation {
    condition     = contains(["REGIONAL", "ZONAL"], var.database_availability)
    error_message = "Use REGIONAL (HA) or ZONAL."
  }
}
variable "image" {
  type    = string
  default = ""
  validation {
    condition     = var.image == "" || can(regex("@sha256:[a-f0-9]{64}$", var.image))
    error_message = "Pin the release image by sha256 digest."
  }
}
variable "enable_jobs" {
  type    = bool
  default = false
}
variable "enable_service" {
  type    = bool
  default = false
}
variable "enable_public_access" {
  type    = bool
  default = false
}
variable "enable_schedule" {
  type    = bool
  default = false
}
variable "secret_versions" {
  description = "Pinned numeric versions for oidc-jwks, oidc-cookie-keys, resend-api-key. Secret values never belong in tfvars."
  type        = map(string)
  default     = {}
  validation {
    condition     = alltrue([for version in values(var.secret_versions) : can(regex("^[1-9][0-9]*$", version))])
    error_message = "Use explicit numeric Secret Manager versions."
  }
}
variable "notification_channels" {
  type    = list(string)
  default = []
}
