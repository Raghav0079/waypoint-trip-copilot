"""Persist grounded trip options.

Revision ID: 0003_trip_options
Revises: 0002_trip_requests
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0003_trip_options"
down_revision: str | None = "0002_trip_requests"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "trip_options",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("trip_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("kind", sa.String(length=16), nullable=False),
        sa.Column("label", sa.Text(), nullable=False),
        sa.Column("total_price", sa.Numeric(precision=18, scale=4), nullable=False),
        sa.Column("currency", sa.String(length=3), nullable=False),
        sa.Column("cancellation", sa.String(length=16), nullable=False),
        sa.Column("travel_minutes", sa.Integer(), nullable=True),
        sa.Column("location_note", sa.Text(), nullable=True),
        sa.Column("source_url", sa.Text(), nullable=False),
        sa.Column("checked_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("origin", sa.String(length=16), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["trip_id"], ["trips.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_trip_options_trip_id", "trip_options", ["trip_id"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_trip_options_trip_id", table_name="trip_options")
    op.drop_table("trip_options")
