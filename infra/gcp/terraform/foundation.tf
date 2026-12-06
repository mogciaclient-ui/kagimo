locals {
  apis         = toset(["run.googleapis.com", "sqladmin.googleapis.com", "secretmanager.googleapis.com", "artifactregistry.googleapis.com", "cloudscheduler.googleapis.com", "monitoring.googleapis.com", "logging.googleapis.com"])
  secret_names = toset(["database-runtime", "database-owner", "oidc-jwks", "oidc-cookie-keys", "resend-api-key", "signal-contract-client", "webhook-signal"])
  env = {
    NODE_ENV            = "production"
    APP_ORIGIN          = "https://kagimo.app"
    ADMIN_ORIGIN        = "https://admin.kagimo.app"
    RP_ID               = "kagimo.app"
    SIGNAL_CLIENT_ID    = "signal"
    SIGNAL_REDIRECT_URI = "https://signal-tool.com/api/kagimo/callback"
    MAIL_FROM           = "kagimo. <noreply@kagimo.app>"
  }
  runtime_secrets = merge({
    DATABASE_URL     = { name = "database-runtime", version = google_secret_manager_secret_version.database["runtime"].version }
    OIDC_JWKS        = { name = "oidc-jwks", version = lookup(var.secret_versions, "oidc-jwks", "1") }
    OIDC_COOKIE_KEYS = { name = "oidc-cookie-keys", version = lookup(var.secret_versions, "oidc-cookie-keys", "1") }
    RESEND_API_KEY   = { name = "resend-api-key", version = lookup(var.secret_versions, "resend-api-key", "1") }
    }, contains(keys(var.secret_versions), "webhook-signal") ? {
    WEBHOOK_SECRET_SIGNAL = { name = "webhook-signal", version = var.secret_versions["webhook-signal"] }
  } : {})
}
resource "google_project_service" "api" {
  for_each           = local.apis
  service            = each.key
  disable_on_destroy = false
}
resource "google_artifact_registry_repository" "images" {
  location      = var.region
  repository_id = "kagimo"
  format        = "DOCKER"
  depends_on    = [google_project_service.api]
}
resource "google_service_account" "identity" {
  for_each     = toset(["runtime", "migration", "scheduler"])
  account_id   = "kagimo-${each.key}"
  display_name = "kagimo ${each.key}"
}
resource "google_project_iam_member" "sql_client" {
  for_each = toset(["runtime", "migration"])
  project  = var.project_id
  role     = "roles/cloudsql.client"
  member   = "serviceAccount:${google_service_account.identity[each.key].email}"
}
resource "google_sql_database_instance" "database" {
  name                = "kagimo-primary"
  database_version    = "POSTGRES_17"
  region              = var.region
  deletion_protection = true
  settings {
    edition                     = "ENTERPRISE"
    tier                        = var.database_tier
    availability_type           = var.database_availability
    disk_type                   = "PD_SSD"
    disk_size                   = 20
    disk_autoresize             = true
    disk_autoresize_limit       = 100
    deletion_protection_enabled = true
    ip_configuration {
      ipv4_enabled = true
      # No authorized networks. Only Cloud SQL connectors/proxy with IAM can connect.
      ssl_mode = "ENCRYPTED_ONLY"
    }
    backup_configuration {
      enabled                        = true
      start_time                     = "18:00"
      point_in_time_recovery_enabled = true
      transaction_log_retention_days = 7
      backup_retention_settings { retained_backups = 7 }
    }
    maintenance_window {
      day          = 7
      hour         = 19
      update_track = "stable"
    }
    user_labels = { application = "kagimo" }
  }
  depends_on = [google_project_service.api]
}
resource "google_sql_database" "app" {
  name     = "kagimo"
  instance = google_sql_database_instance.database.name
}
resource "random_password" "database" {
  for_each = toset(["runtime", "owner"])
  length   = 48
  special  = false
}
resource "google_sql_user" "owner" {
  name     = "postgres"
  instance = google_sql_database_instance.database.name
  password = random_password.database["owner"].result
}
# The restricted runtime role is created by the migration job, never as Cloud SQL superuser.
resource "google_secret_manager_secret" "secret" {
  for_each  = local.secret_names
  secret_id = "kagimo-${each.key}"
  replication {
    auto {}
  }
  deletion_protection = true
  depends_on          = [google_project_service.api]
}
resource "google_secret_manager_secret_version" "database" {
  for_each    = toset(["runtime", "owner"])
  secret      = google_secret_manager_secret.secret["database-${each.key}"].id
  secret_data = "postgresql://${each.key == "owner" ? "postgres" : "kagimo_runtime"}:${random_password.database[each.key].result}@localhost/kagimo?host=/cloudsql/${google_sql_database_instance.database.connection_name}"
  depends_on  = [google_sql_user.owner, google_sql_database.app]
}
resource "google_secret_manager_secret_iam_member" "runtime" {
  for_each  = toset(["database-runtime", "oidc-jwks", "oidc-cookie-keys", "resend-api-key", "webhook-signal"])
  secret_id = google_secret_manager_secret.secret[each.key].id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.identity["runtime"].email}"
}
resource "google_secret_manager_secret_iam_member" "migration" {
  for_each  = toset(["database-runtime", "database-owner"])
  secret_id = google_secret_manager_secret.secret[each.key].id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.identity["migration"].email}"
}
