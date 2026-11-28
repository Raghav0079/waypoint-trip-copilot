.PHONY: lint typecheck test check

lint:
	uv run --directory apps/api ruff check .
	npm run schemas:typecheck
	npm run web:lint

typecheck:
	uv run --directory apps/api mypy src
	npm run web:typecheck

test:
	uv run --directory apps/api pytest

check: lint typecheck test
