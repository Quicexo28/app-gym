"""add_step_counts

Revision ID: cef12f10765e
Revises: d8a2f5c1b947
Create Date: 2026-11-27 12:00:00.000000

Pasos por atleta y dia local, con origen del dato (manual o sincronizado).
Una fila por (atleta, dia, origen): el dato manual y el sincronizado conviven.
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "cef12f10765e"
down_revision: Union[str, Sequence[str], None] = "d8a2f5c1b947"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "step_counts",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("athlete_id", sa.String(), nullable=False),
        sa.Column("day", sa.Date(), nullable=False),
        sa.Column("source", sa.String(length=16), nullable=False),
        sa.Column("steps", sa.Integer(), nullable=False),
        sa.Column("created_at_utc", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at_utc", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["athlete_id"], ["athletes.athlete_id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "athlete_id", "day", "source", name="uq_step_counts_athlete_day_source"
        ),
        sa.CheckConstraint("source IN ('manual', 'synced')", name="ck_step_counts_source"),
    )


def downgrade() -> None:
    op.drop_table("step_counts")
