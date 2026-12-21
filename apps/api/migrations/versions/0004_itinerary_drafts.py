"""Persist drafted trip itineraries and assumptions.

Revision ID: 0004_itinerary_drafts
Revises: 0003_trip_options
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0004_itinerary_drafts"
down_revision: str | None = "0003_trip_options"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "itinerary_drafts",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("trip_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("selected_option_ids", sa.JSON(), nullable=False),
        sa.Column("days", sa.JSON(), nullable=False),
        sa.Column("tradeoff_summary", sa.Text(), nullable=False),
        sa.Column("generator", sa.String(length=32), nullable=False),
        sa.Column("model", sa.String(length=128), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["trip_id"], ["trips.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_itinerary_drafts_trip_id",
        "itinerary_drafts",
        ["trip_id"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index("ix_itinerary_drafts_trip_id", table_name="itinerary_drafts")
    op.drop_table("itinerary_drafts")
