output "api_url" {
  description = "Public Cloud Run URL for the API."
  value       = google_cloud_run_v2_service.api.uri
}

output "web_url" {
  description = "Public Cloud Run URL for the web app."
  value       = google_cloud_run_v2_service.web.uri
}

output "artifact_registry_repository" {
  description = "Docker repository path for CI image pushes."
  value       = "${var.region}-docker.pkg.dev/${var.project_id}/${google_artifact_registry_repository.images.repository_id}"
}

output "workload_identity_provider" {
  description = "Provider resource name for the GitHub Actions repository variable."
  value       = google_iam_workload_identity_pool_provider.github.name
}

output "deploy_service_account" {
  description = "Service account email for the GitHub Actions repository variable."
  value       = google_service_account.deployer.email
}
