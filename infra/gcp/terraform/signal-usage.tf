variable "enable_signal_usage_job" {
  type    = bool
  default = false
}
variable "enable_signal_usage_schedule" {
  type    = bool
  default = false
}
variable "signal_usage_image" {
  type    = string
  default = ""
  validation {
    condition     = var.signal_usage_image == "" || can(regex("@sha256:[a-f0-9]{64}$", var.signal_usage_image))
    error_message = "Pin the Signal usage image by digest."
  }
}
variable "signal_contract_client_id" {
  type    = string
  default = ""
}
variable "signal_usage_secret_versions" {
  description = "Explicit versions for database, ca and client. Values never belong here."
  type        = map(string)
  default     = {}
  validation {
    condition     = alltrue([for version in values(var.signal_usage_secret_versions) : can(regex("^[1-9][0-9]*$", version))])
    error_message = "Use pinned numeric versions."
  }
}
locals {
  signal_usage_secrets = {
    DATABASE_URL                  = { name = "signal-v2-supabase-runtime", version = lookup(var.signal_usage_secret_versions, "database", "1") }
    DATABASE_CA_CERT              = { name = "signal-v2-supabase-ca", version = lookup(var.signal_usage_secret_versions, "ca", "1") }
    KAGIMO_CONTRACT_CLIENT_SECRET = { name = "kagimo-signal-contract-client", version = lookup(var.signal_usage_secret_versions, "client", "1") }
  }
}
resource "google_service_account" "signal_usage" {
  count        = var.enable_signal_usage_job ? 1 : 0
  account_id   = "kagimo-signal-usage"
  display_name = "Signal contract usage reporter"
}
resource "google_secret_manager_secret_iam_member" "signal_usage" {
  for_each   = var.enable_signal_usage_job ? local.signal_usage_secrets : {}
  secret_id  = each.value.name
  role       = "roles/secretmanager.secretAccessor"
  member     = "serviceAccount:${google_service_account.signal_usage[0].email}"
  depends_on = [google_secret_manager_secret.secret]
}
resource "google_cloud_run_v2_job" "signal_usage" {
  count               = var.enable_signal_usage_job ? 1 : 0
  name                = "kagimo-signal-usage"
  location            = var.region
  deletion_protection = true
  template {
    task_count  = 1
    parallelism = 1
    template {
      service_account = google_service_account.signal_usage[0].email
      timeout         = "900s"
      max_retries     = 0
      containers {
        image = var.signal_usage_image
        resources { limits = { cpu = "1", memory = "512Mi" } }
        dynamic "env" {
          for_each = { NODE_ENV = "production", SIGNAL_DEMO = "0", KAGIMO_CONTRACTS_ENABLED = "1", KAGIMO_ISSUER = "https://kagimo.app", KAGIMO_CONTRACT_CLIENT_ID = var.signal_contract_client_id }
          content {
            name  = env.key
            value = env.value
          }
        }
        dynamic "env" {
          for_each = local.signal_usage_secrets
          content {
            name = env.key
            value_source {
              secret_key_ref {
                secret  = env.value.name
                version = env.value.version
              }
            }
          }
        }
      }
    }
  }
  depends_on = [google_secret_manager_secret_iam_member.signal_usage, google_project_service.api]
  lifecycle {
    precondition {
      condition     = var.signal_usage_image != "" && var.signal_contract_client_id != "" && alltrue([for name in ["database", "ca", "client"] : contains(keys(var.signal_usage_secret_versions), name)])
      error_message = "Pin Signal image, product client ID and its three secret versions."
    }
  }
}
resource "google_cloud_run_v2_job_iam_member" "signal_usage" {
  count    = var.enable_signal_usage_job ? 1 : 0
  project  = var.project_id
  location = var.region
  name     = google_cloud_run_v2_job.signal_usage[0].name
  role     = "roles/run.invoker"
  member   = "serviceAccount:${google_service_account.identity["scheduler"].email}"
}
resource "google_cloud_scheduler_job" "signal_usage" {
  count            = var.enable_signal_usage_job ? 1 : 0
  name             = "kagimo-signal-usage-daily"
  region           = var.region
  schedule         = "0 3 * * *"
  time_zone        = "Asia/Tokyo"
  paused           = !var.enable_signal_usage_schedule
  attempt_deadline = "30s"
  retry_config { retry_count = 0 }
  http_target {
    uri         = "https://run.googleapis.com/v2/projects/${var.project_id}/locations/${var.region}/jobs/${google_cloud_run_v2_job.signal_usage[0].name}:run"
    http_method = "POST"
    body        = base64encode("{}")
    headers     = { "Content-Type" = "application/json" }
    oauth_token { service_account_email = google_service_account.identity["scheduler"].email }
  }
  depends_on = [google_cloud_run_v2_job_iam_member.signal_usage]
}
