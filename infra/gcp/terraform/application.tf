resource "google_cloud_run_v2_job" "migration" {
  count               = var.enable_jobs ? 1 : 0
  name                = "kagimo-migration"
  location            = var.region
  deletion_protection = true
  template {
    task_count  = 1
    parallelism = 1
    template {
      service_account = google_service_account.identity["migration"].email
      timeout         = "300s"
      max_retries     = 0
      volumes {
        name = "cloudsql"
        cloud_sql_instance { instances = [google_sql_database_instance.database.connection_name] }
      }
      containers {
        image   = var.image
        command = ["node"]
        args    = ["--import", "tsx", "scripts/migrate-production.ts"]
        resources { limits = { cpu = "1", memory = "512Mi" } }
        volume_mounts {
          name       = "cloudsql"
          mount_path = "/cloudsql"
        }
        env {
          name  = "NODE_ENV"
          value = "production"
        }
        dynamic "env" {
          for_each = { DATABASE_URL = "owner", RUNTIME_DATABASE_URL = "runtime" }
          content {
            name = env.key
            value_source {
              secret_key_ref {
                secret  = google_secret_manager_secret.secret["database-${env.value}"].secret_id
                version = google_secret_manager_secret_version.database[env.value].version
              }
            }
          }
        }
      }
    }
  }
  depends_on = [google_secret_manager_secret_iam_member.migration, google_project_iam_member.sql_client]
  lifecycle {
    precondition {
      condition     = var.image != ""
      error_message = "Build and pin an application image before enabling jobs."
    }
  }
}
resource "google_cloud_run_v2_job" "maintenance" {
  count               = var.enable_jobs ? 1 : 0
  name                = "kagimo-maintenance"
  location            = var.region
  deletion_protection = true
  template {
    task_count  = 1
    parallelism = 1
    template {
      service_account = google_service_account.identity["runtime"].email
      timeout         = "55s"
      max_retries     = 0
      volumes {
        name = "cloudsql"
        cloud_sql_instance { instances = [google_sql_database_instance.database.connection_name] }
      }
      containers {
        image   = var.image
        command = ["node"]
        args    = ["--import", "tsx", "scripts/maintenance.ts"]
        resources { limits = { cpu = "1", memory = "512Mi" } }
        volume_mounts {
          name       = "cloudsql"
          mount_path = "/cloudsql"
        }
        dynamic "env" {
          for_each = local.env
          content {
            name  = env.key
            value = env.value
          }
        }
        dynamic "env" {
          for_each = local.runtime_secrets
          content {
            name = env.key
            value_source {
              secret_key_ref {
                secret  = google_secret_manager_secret.secret[env.value.name].secret_id
                version = env.value.version
              }
            }
          }
        }
      }
    }
  }
  depends_on = [google_secret_manager_secret_iam_member.runtime, google_project_iam_member.sql_client]
  lifecycle {
    precondition {
      condition     = var.image != "" && alltrue([for name in ["oidc-jwks", "oidc-cookie-keys", "resend-api-key"] : contains(keys(var.secret_versions), name)])
      error_message = "Pin an image and all three externally supplied secret versions before enabling jobs."
    }
  }
}
resource "google_cloud_run_v2_service" "app" {
  count               = var.enable_service ? 1 : 0
  name                = "kagimo"
  location            = var.region
  deletion_protection = true
  ingress             = "INGRESS_TRAFFIC_ALL"
  template {
    service_account                  = google_service_account.identity["runtime"].email
    execution_environment            = "EXECUTION_ENVIRONMENT_GEN2"
    max_instance_request_concurrency = 40
    scaling {
      min_instance_count = 0
      max_instance_count = 3
    }
    volumes {
      name = "cloudsql"
      cloud_sql_instance { instances = [google_sql_database_instance.database.connection_name] }
    }
    containers {
      image = var.image
      ports { container_port = 8080 }
      resources {
        limits            = { cpu = "1", memory = "1Gi" }
        cpu_idle          = true
        startup_cpu_boost = true
      }
      volume_mounts {
        name       = "cloudsql"
        mount_path = "/cloudsql"
      }
      startup_probe {
        initial_delay_seconds = 0
        period_seconds        = 5
        timeout_seconds       = 3
        failure_threshold     = 30
        http_get { path = "/api/health" }
      }
      dynamic "env" {
        for_each = local.env
        content {
          name  = env.key
          value = env.value
        }
      }
      dynamic "env" {
        for_each = local.runtime_secrets
        content {
          name = env.key
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.secret[env.value.name].secret_id
              version = env.value.version
            }
          }
        }
      }
    }
  }
  depends_on = [google_secret_manager_secret_iam_member.runtime, google_project_iam_member.sql_client]
  lifecycle {
    precondition {
      condition     = var.enable_jobs && var.image != "" && alltrue([for name in ["oidc-jwks", "oidc-cookie-keys", "resend-api-key"] : contains(keys(var.secret_versions), name)])
      error_message = "Prepare jobs, pin the image and secrets, and execute migration before enabling the service."
    }
  }
}
resource "google_cloud_run_v2_service_iam_member" "public" {
  count    = var.enable_service && var.enable_public_access ? 1 : 0
  project  = var.project_id
  location = var.region
  name     = google_cloud_run_v2_service.app[0].name
  role     = "roles/run.invoker"
  member   = "allUsers"
}
resource "google_cloud_run_v2_job_iam_member" "scheduler" {
  count    = var.enable_jobs ? 1 : 0
  project  = var.project_id
  location = var.region
  name     = google_cloud_run_v2_job.maintenance[0].name
  role     = "roles/run.invoker"
  member   = "serviceAccount:${google_service_account.identity["scheduler"].email}"
}
resource "google_cloud_scheduler_job" "maintenance" {
  count            = var.enable_jobs ? 1 : 0
  name             = "kagimo-maintenance"
  region           = var.region
  schedule         = "* * * * *"
  time_zone        = "Asia/Tokyo"
  paused           = !var.enable_schedule
  attempt_deadline = "30s"
  retry_config { retry_count = 0 }
  http_target {
    uri         = "https://run.googleapis.com/v2/projects/${var.project_id}/locations/${var.region}/jobs/${google_cloud_run_v2_job.maintenance[0].name}:run"
    http_method = "POST"
    headers     = { "Content-Type" = "application/json" }
    body        = base64encode("{}")
    oauth_token { service_account_email = google_service_account.identity["scheduler"].email }
  }
  depends_on = [google_cloud_run_v2_job_iam_member.scheduler]
}
