FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    UV_CACHE_DIR=/tmp/uv-cache

WORKDIR /app

RUN pip install --no-cache-dir "uv==0.11.23" \
    && useradd --create-home --uid 10001 --shell /usr/sbin/nologin appuser

COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project

COPY src ./src
COPY alembic.ini ./
COPY migrations ./migrations
RUN uv sync --frozen --no-dev \
    && chown -R appuser:appuser /app

USER appuser
ENV PATH="/app/.venv/bin:${PATH}"
EXPOSE 8080

CMD ["sh", "-c", "alembic upgrade head && uvicorn waypoint_api.main:app --host 0.0.0.0 --port ${PORT:-8080}"]
