# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Waypoint is an AI trip-decision copilot that drafts itineraries and explains trade-offs without booking travel. The repository is a monorepo with:

- `apps/api`: FastAPI service (Python 3.12+, uv)
- `apps/web`: Next.js application (Node.js 22+, React 19)
- `packages/schemas`: Shared TypeScript contracts (Zod)
- `infra/terraform`: Google Cloud infrastructure
- `docs/DECISIONS.md`: Architecture decision log

## Common Development Commands

### Root (package.json)
```bash
npm run lint           # Run all linting (schemas, web, API)
npm run typecheck      # Run all type checking (web, API)
npm run test           # Run API tests
npm run check          # Run lint + typecheck + test
```

### API (apps/api) - Use uv
```bash
uv run --directory apps/api pytest           # Run tests
uv run --directory apps/api ruff check .     # Lint
uv run --directory apps/api mypy src         # Type check
uv run --directory apps/api alembic upgrade head  # Run migrations
```

### Web (apps/web)
```bash
npm run dev        # Start dev server
npm run build      # Build for production
npm run start      # Start production server
npm run lint       # ESLint
npm run typecheck  # tsc --noEmit
```

### Schemas (packages/schemas)
```bash
npm run typecheck  # tsc --noEmit
```

### Docker Compose (full stack)
```bash
cp .env.example .env
docker compose up --build
# Web at http://localhost:3000, API at http://localhost:8000
```

## Architecture Highlights

### API Structure
- **Entry point**: `apps/api/src/waypoint_api/main.py` - FastAPI app with lifespan, security/request-ID logging middleware, health/ready endpoints, and CRUD/search/draft routes for `/trips`, `/options`, and `/itineraries` (including `PATCH` updates and `parent_draft_id` refinement)
- **Security**: `security.py` - Constant-time `X-Waypoint-Token` verification (`WAYPOINT_INTERNAL_TOKEN`) and bounded in-memory sliding-window rate limiter (`WAYPOINT_RATE_LIMIT_PER_MINUTE`)
- **Providers & Drafter**: `providers.py` (Amadeus OAuth token + 5-min TTL search cache + bounded retries + sandbox fallback) and `drafter.py` (NVIDIA NIM with bounded retries, optional `NVIDIA_NIM_FALLBACK_ON_ERROR`, explicit per-currency subtotals, and `parent_draft_id` refinement)
- **Models**: `models.py` - SQLAlchemy records with UUID PK, JSON columns for preferences/constraints/days
- **Schemas**: `schemas.py` - Strict Pydantic models with custom validators for dates/money/updates
- **Database**: `database.py` - Async SQLAlchemy engine/session factory, `DATABASE_URL` normalization for Render/Neon/Supabase

### Web Structure
- **App Router**: `apps/web/src/app/` - Next.js 16 with React 19
- **Page**: `page.tsx` - Client-side form with Zod validation via `@waypoint/schemas`
- **API Route**: `app/api/trips/route.ts` - Proxies to FastAPI, validates with shared schemas
- **Shared schemas**: `@waypoint/schemas` package (Zod) used by both web and API proxy

### Key Design Decisions (from DECISIONS.md)
1. **Provider facts outside LLM**: Prices/terms from APIs or user data only; schemas require `source_url` + `checked_at`
2. **Portable PostgreSQL**: Only `DATABASE_URL` + SQLAlchemy async; no Cloud SQL-specific features
3. **Explicit cost inputs**: Cloud SQL tier, billing account, budget required - no Terraform defaults
4. **Workload Identity Federation**: GitHub Actions OIDC → narrow-scoped service account (main branch only)
5. **Migrations as Cloud Run job**: Dedicated job runs `alembic upgrade head` before API/web deploy
6. **Health vs Ready**: `/healthz` = process alive; `/readyz` = process + PostgreSQL reachable
7. **Persist before draft**: Trip requests saved to PG first; itinerary drafting is separate step

## Testing Patterns

### API Tests (pytest + httpx + ASGITransport)
- `test_health.py`: Health/ready endpoint behavior with monkeypatched DB
- `test_schemas.py`: Pydantic validation (currency default, date ordering, money type, Option provenance)
- `test_trips.py`: POST /trips with mocked AsyncSession; tests success, validation errors, DB unavailable, write failures

Run single test: `uv run --directory apps/api pytest apps/api/tests/test_trips.py::test_create_trip_saves_and_returns_request -v`

## Environment Variables

| Variable | Used By | Description |
|----------|---------|-------------|
| `DATABASE_URL` | API | PostgreSQL asyncpg connection string |
| `NVIDIA_API_KEY` | API | Optional NVIDIA NIM API key (`nvapi-...`); falls back to deterministic baseline if unset |
| `NVIDIA_NIM_MODEL` | API | Optional NVIDIA NIM model ID (default `nvidia/nemotron-3.5-lightning-30b-a3b`) |
| `NVIDIA_NIM_BASE_URL` | API | Optional NVIDIA NIM base URL (default `https://integrate.api.nvidia.com/v1`) |
| `NVIDIA_NIM_FALLBACK_ON_ERROR` | API | Optional (`true`/`false`, default `false`); falls back to deterministic baseline if NVIDIA NIM fails |
| `AMADEUS_CLIENT_ID` | API | Optional Amadeus API key for live option lookup (falls back to sandbox quotes if unset) |
| `AMADEUS_CLIENT_SECRET` | API | Optional Amadeus API secret for live option lookup |
| `AMADEUS_BASE_URL` | API | Optional Amadeus base URL (default `https://test.api.amadeus.com`) |
| `WAYPOINT_INTERNAL_TOKEN` | API & Web | Optional shared secret (`X-Waypoint-Token`) protecting non-health API routes; auto-generated on Render |
| `WAYPOINT_RATE_LIMIT_PER_MINUTE` | API | Optional per-client rate limit for `/options/search` and `/itineraries` (default `20`) |
| `POSTGRES_PASSWORD` | Docker Compose | Local DB password |
| `POSTGRES_PORT` | Docker Compose | Local DB host port (default 5433) |
| `WAYPOINT_API_URL` | Web | API base URL (default `http://127.0.0.1:8000`) |

## Infrastructure (Terraform)

Located in `infra/terraform/`. Key variables (all required, no defaults):
- `project_id`, `region`, `github_repository`
- `cloud_sql_tier`, `billing_account_id`
- `monthly_budget_amount`, `budget_currency_code`

Apply manually after review:
```bash
terraform -chdir=infra/terraform init
terraform -chdir=infra/terraform validate
terraform -chdir=infra/terraform plan -var="project_id=..." ...
terraform -chdir=infra/terraform apply
```

GitHub Actions variables to set after apply: `GCP_PROJECT_ID`, `GCP_REGION`, `GCP_WORKLOAD_IDENTITY_PROVIDER`, `GCP_DEPLOY_SERVICE_ACCOUNT`