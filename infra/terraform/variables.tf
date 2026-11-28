variable "project_id" {
  description = "Google Cloud project ID with billing enabled."
  type        = string
}

variable "region" {
  description = "Google Cloud region for Cloud Run, Cloud SQL, and Artifact Registry."
  type        = string
}

variable "github_repository" {
  description = "GitHub repository allowed to deploy, in owner/name form."
  type        = string

  validation {
    condition     = can(regex("^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$", var.github_repository))
    error_message = "Use the GitHub owner/name repository format."
  }
}

variable "cloud_sql_tier" {
  description = "Explicit Cloud SQL machine tier. Cloud SQL incurs ongoing charges; choose this before applying."
  type        = string

  validation {
    condition     = length(trimspace(var.cloud_sql_tier)) > 0
    error_message = "Select a Cloud SQL tier explicitly."
  }
}

variable "billing_account_id" {
  description = "Billing account ID used to create budget alerts."
  type        = string
}

variable "monthly_budget_amount" {
  description = "Monthly alert threshold amount, expressed as a whole number in budget_currency_code."
  type        = number

  validation {
    condition     = var.monthly_budget_amount > 0 && floor(var.monthly_budget_amount) == var.monthly_budget_amount
    error_message = "Set a positive whole-number budget amount."
  }
}

variable "budget_currency_code" {
  description = "ISO 4217 currency code matching the billing account."
  type        = string

  validation {
    condition     = can(regex("^[A-Z]{3}$", var.budget_currency_code))
    error_message = "Use a three-letter uppercase currency code."
  }
}

variable "api_image" {
  description = "Initial API container image. CI replaces it after the first infrastructure deployment."
  type        = string
  default     = "us-docker.pkg.dev/cloudrun/container/hello"
}

variable "web_image" {
  description = "Initial web container image. CI replaces it after the first infrastructure deployment."
  type        = string
  default     = "us-docker.pkg.dev/cloudrun/container/hello"
}
