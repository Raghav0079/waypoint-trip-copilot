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
