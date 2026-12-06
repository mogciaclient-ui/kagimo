output "image_repository" { value = "${var.region}-docker.pkg.dev/${var.project_id}/${google_artifact_registry_repository.images.repository_id}/app" }
output "database_connection_name" { value = google_sql_database_instance.database.connection_name }
output "service_url" { value = try(google_cloud_run_v2_service.app[0].uri, null) }
output "migration_job" { value = try(google_cloud_run_v2_job.migration[0].name, null) }
output "maintenance_job" { value = try(google_cloud_run_v2_job.maintenance[0].name, null) }
output "resources_for_review" {
  value = {
    project          = var.project_id
    region           = var.region
    database         = "PostgreSQL17 ${var.database_tier}, ${var.database_availability}, SSD20GiB(auto up to100GiB), 7 backups/PITR7days"
    run              = "0..3 instances, 1vCPU/1GiB, max40requests/instance"
    jobs_enabled     = var.enable_jobs
    service_enabled  = var.enable_service
    public_access    = var.enable_public_access
    scheduler_active = var.enable_schedule
  }
}
