resource "google_monitoring_alert_policy" "server_errors" {
  count                 = var.enable_service ? 1 : 0
  display_name          = "kagimo: repeated HTTP 5xx"
  combiner              = "OR"
  notification_channels = var.notification_channels
  conditions {
    display_name = "At least 5 server errors per minute for 2 minutes"
    condition_threshold {
      filter          = "resource.type = \"cloud_run_revision\" AND resource.labels.service_name = \"kagimo\" AND metric.type = \"run.googleapis.com/request_count\" AND metric.labels.response_code_class = \"5xx\""
      comparison      = "COMPARISON_GE"
      threshold_value = 5
      duration        = "120s"
      aggregations {
        alignment_period     = "60s"
        per_series_aligner   = "ALIGN_SUM"
        cross_series_reducer = "REDUCE_SUM"
      }
    }
  }
  depends_on = [google_project_service.api]
}
resource "google_monitoring_alert_policy" "job_failure" {
  count                 = var.enable_jobs ? 1 : 0
  display_name          = "kagimo: maintenance execution failed"
  combiner              = "OR"
  notification_channels = var.notification_channels
  conditions {
    display_name = "A failed maintenance execution"
    condition_threshold {
      filter          = "resource.type = \"cloud_run_job\" AND resource.labels.job_name = \"kagimo-maintenance\" AND metric.type = \"run.googleapis.com/job/completed_execution_count\" AND metric.labels.result = \"failed\""
      comparison      = "COMPARISON_GT"
      threshold_value = 0
      duration        = "0s"
      aggregations {
        alignment_period     = "60s"
        per_series_aligner   = "ALIGN_SUM"
        cross_series_reducer = "REDUCE_SUM"
      }
    }
  }
  depends_on = [google_project_service.api]
}
