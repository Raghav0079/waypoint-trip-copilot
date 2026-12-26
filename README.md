# Waypoint

Waypoint is an AI trip-decision copilot. It drafts itineraries and explains trade-offs; it does not book travel. Provider or user-supplied data is the sole source of prices, availability, and cancellation terms.

## Repository

- `apps/api`: FastAPI service
- `apps/web`: Next.js application
- `packages/schemas`: shared TypeScript contracts
- `infra/terraform`: Google Cloud infrastructure
- `docs/DECISIONS.md`: architecture decision log

## Local API

The API requires Python 3.12+ and [uv](https://docs.astral.sh/uv/). The web app requires Node.js 22+ and npm. Start the local stack with Docker Compose:

```powershell
Copy-Item .env.example .env
docker compose up --build
```

The web app is available at `http://localhost:3000`; the API is at `http://localhost:8000`. `GET /healthz` reports process health. `GET /readyz` also checks the PostgreSQL connection and returns `503` until `DATABASE_URL` points to a reachable database.

Run API checks with `uv run --directory apps/api pytest`, `uv run --directory apps/api ruff check .`, and `uv run --directory apps/api mypy src`. Run web and shared schema checks with `npm run web:lint`, `npm run web:typecheck`, and `npm run schemas:typecheck`.

## Infrastructure safety

Terraform configuration is not applied automatically. Cloud SQL incurs ongoing charges; its machine tier, billing account, and monthly budget are required inputs without defaults. Budget alerts notify but do not cap spending. Review and explicitly provide those values before provisioning.

See [`infra/terraform/README.md`](infra/terraform/README.md) for the provisioning gate and GitHub Actions setup.

## Render deployment (free tier)

[`render.yaml`](render.yaml) defines a Render Blueprint with `waypoint-api`, `waypoint-web`, and `waypoint-db` (PostgreSQL 16).

1. In Render, choose **New + -> Blueprint** and select this GitHub repository.
2. Render automatically generates `WAYPOINT_INTERNAL_TOKEN` on `waypoint-api` and shares it with `waypoint-web` (`X-Waypoint-Token`) so the API rejects direct unauthenticated requests while keeping `/healthz` and `/readyz` public for health checks.
3. When prompted, enter `NVIDIA_API_KEY` (or leave empty to use the deterministic fallback drafter). Optional `AMADEUS_CLIENT_ID` / `AMADEUS_CLIENT_SECRET` enable live provider search.
4. Render free web services sleep after 15 minutes of inactivity (~30–60s cold start), and Render's free PostgreSQL instance expires 30 days after creation. For a free database without a 30-day limit, replace `DATABASE_URL` on `waypoint-api` with a Neon or Supabase PostgreSQL connection string (`apps/api` automatically normalizes `postgresql://` and `sslmode=require` for `asyncpg`).

## Security & Scope

This release operates as a single-workspace deployment protected at the API boundary by `WAYPOINT_INTERNAL_TOKEN`, per-client rate limiting on quota-consuming endpoints (`/options/search`, `/itineraries`), security response headers, and structured request-ID logging. Multi-user authentication and per-user trip ownership are intentionally out of scope for v1.
