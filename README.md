# Waypoint

Waypoint is an AI trip-decision copilot. It drafts itineraries and explains trade-offs; it does not book travel. Provider or user-supplied data is the sole source of prices, availability, and cancellation terms.

## Repository

- `apps/api`: FastAPI service
- `apps/web`: Next.js application
- `packages/schemas`: shared TypeScript contracts
- `infra/terraform`: Google Cloud infrastructure
- `docs/DECISIONS.md`: architecture decision log

## Local API

The API requires Python 3.12+ and [uv](https://docs.astral.sh/uv/). From `apps/api`:

```powershell
uv sync --extra dev
uv run uvicorn waypoint_api.main:app --reload
```

`GET /healthz` reports process health. `GET /readyz` also checks the PostgreSQL connection and returns `503` until `DATABASE_URL` points to a reachable database.

## Infrastructure safety

Terraform configuration is not applied automatically. Cloud SQL incurs ongoing charges; its machine tier, billing account, and monthly budget are required inputs without defaults. Budget alerts notify but do not cap spending. Review and explicitly provide those values before provisioning.
