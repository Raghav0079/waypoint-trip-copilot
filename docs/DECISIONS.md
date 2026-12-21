# Decisions

## 2026-11-28: Keep provider facts outside the LLM lane

The LLM may draft itineraries, assumptions, and explanations, but option prices and terms must come from an API or user-submitted data. Shared schemas require a source URL and checked timestamp so unsupported options are rejected at the boundary.

## 2026-11-28: Use portable PostgreSQL configuration

The application reads PostgreSQL connectivity only from `DATABASE_URL` and uses SQLAlchemy's async engine. No Cloud SQL-specific database features are required, so the database can move to another managed PostgreSQL provider.

## 2026-11-28: Require explicit cost inputs for cloud provisioning

Cloud SQL machine tier and billing budget values have no Terraform defaults. Infrastructure is configuration-only until the operator explicitly chooses those values and runs Terraform.

## 2026-11-28: Authenticate CI with Workload Identity Federation

GitHub Actions exchanges its OIDC token for a narrowly scoped deployment service account, restricted to this repository's `main` branch. No service-account key is stored in GitHub or the repository.

## 2026-11-28: Deploy migrations as a Cloud Run job

The deployment workflow updates and runs a dedicated Cloud Run migration job before updating API and web services. The job uses the same API image and Secret Manager database URL as the API, avoiding a direct database credential in GitHub Actions.

## 2026-11-28: Separate process and dependency health

`/healthz` checks that the API process responds; `/readyz` additionally verifies PostgreSQL connectivity. This lets the platform distinguish a live process from an instance ready to serve database-dependent traffic.

## 2026-11-28: Persist trip requests before itinerary generation

The initial trip flow stores the validated request in PostgreSQL and returns its ID and creation time. Preferences and constraints remain JSON lists, and the request is not presented as an itinerary; drafting is a separate next step.

## 2026-12-21: Draft itineraries via NVIDIA NIM with persisted history and grounded options

Phase 3 drafts day-by-day itineraries via NVIDIA NIM's OpenAI-compatible Chat Completions endpoint (`NVIDIA_API_KEY`, `NVIDIA_NIM_MODEL`), falling back to a deterministic local baseline when `NVIDIA_API_KEY` is unset. Drafts are persisted as history rows in `itinerary_drafts` linked to the selected `trip_options` IDs, and all prices, terms, and source URLs remain anchored to persisted options rather than LLM prose.

## 2026-12-21: Pluggable provider search with explicit live vs. sandbox labeling

Phase 4 adds `POST /trips/{trip_id}/options/search` via a pluggable `OptionProvider` protocol (`AmadeusOptionProvider` when `AMADEUS_CLIENT_ID` and `AMADEUS_CLIENT_SECRET` are set, or `SandboxOptionProvider` locally). Search responses declare `provider` and `is_live` explicitly so sandbox reference quotes are never presented as live market pricing, and users review candidates before saving them to `trip_options`.
