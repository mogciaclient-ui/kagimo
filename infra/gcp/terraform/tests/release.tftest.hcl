mock_provider "google" {}
mock_provider "random" {}
run "foundation_stays_private" {
  command = plan
  variables { project_id = "signal-9b304" }
  assert {
    condition     = length(google_cloud_run_v2_service.app) == 0 && length(google_cloud_run_v2_job.maintenance) == 0 && length(google_cloud_run_v2_service_iam_member.public) == 0
    error_message = "Initial infrastructure must not publish or run the application."
  }
  assert {
    condition     = google_sql_database_instance.database.deletion_protection && google_sql_database_instance.database.settings[0].backup_configuration[0].point_in_time_recovery_enabled
    error_message = "The database needs deletion protection and point-in-time recovery."
  }
  assert {
    condition     = length(google_secret_manager_secret_iam_member.runtime) == 5 && !contains(keys(google_secret_manager_secret_iam_member.runtime), "database-owner")
    error_message = "The runtime must never read the owner secret."
  }
}
run "release_is_private_and_scheduler_paused" {
  command = plan
  variables {
    project_id      = "signal-9b304"
    image           = "asia-northeast1-docker.pkg.dev/signal-9b304/kagimo/app@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
    enable_jobs     = true
    enable_service  = true
    secret_versions = { oidc-jwks = "1", oidc-cookie-keys = "1", resend-api-key = "1" }
  }
  assert {
    condition     = length(google_cloud_run_v2_service_iam_member.public) == 0 && google_cloud_scheduler_job.maintenance[0].paused
    error_message = "A prepared release must stay private and unscheduled until explicitly enabled."
  }
  assert {
    condition     = google_cloud_run_v2_job.maintenance[0].template[0].parallelism == 1 && google_cloud_run_v2_job.maintenance[0].template[0].template[0].max_retries == 0
    error_message = "Maintenance must not fan out or retry blindly."
  }
}
run "missing_release_inputs_are_rejected" {
  command = plan
  variables {
    project_id  = "signal-9b304"
    enable_jobs = true
  }
  expect_failures = [google_cloud_run_v2_job.migration[0], google_cloud_run_v2_job.maintenance[0]]
}
run "signal_daily_report_waits_for_explicit_start" {
  command = plan
  variables {
    project_id                   = "signal-9b304"
    enable_signal_usage_job      = true
    signal_usage_image           = "asia-northeast1-docker.pkg.dev/signal-9b304/kagimo/signal-usage@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
    signal_contract_client_id    = "signal-contracts"
    signal_usage_secret_versions = { database = "2", ca = "1", client = "1" }
  }
  assert {
    condition     = google_cloud_scheduler_job.signal_usage[0].paused && google_cloud_scheduler_job.signal_usage[0].schedule == "0 3 * * *"
    error_message = "Daily usage must be prepared but paused until explicitly started."
  }
}
run "webhook_key_is_injected_only_when_version_is_explicit" {
  command = plan
  variables {
    project_id      = "signal-9b304"
    secret_versions = { webhook-signal = "2" }
  }
  assert {
    condition     = local.runtime_secrets["WEBHOOK_SECRET_SIGNAL"].version == "2" && !contains(keys(local.runtime_secrets), "DATABASE_OWNER_URL")
    error_message = "The webhook key needs an explicit version and must not grant owner database access."
  }
}
