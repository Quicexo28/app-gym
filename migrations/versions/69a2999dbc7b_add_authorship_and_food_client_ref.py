"""add_authorship_and_food_client_ref

Revision ID: 69a2999dbc7b
Revises: 9500b468afad
Create Date: 2026-12-02 18:00:00.000000

- `step_counts.logged_by_user_id`: quien escribio cada dato de pasos. Las filas
  anteriores quedan en NULL: no se puede saber quien las escribio.
- `athletes.created_by_user_id`: coach que creo un atleta sin cuenta (`coach_*`).
  Se rellena con el primer coach asignado o, si ya no tiene ninguno, con quien
  guardo su plan (lo crea el mismo coach al darlo de alta).
- `food_products.client_ref`: idempotencia del alta de alimentos, unico por autor.
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "69a2999dbc7b"
down_revision: Union[str, Sequence[str], None] = "9500b468afad"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("step_counts", sa.Column("logged_by_user_id", sa.UUID(), nullable=True))
    op.create_foreign_key(
        "fk_step_counts_logged_by_user_id_users",
        "step_counts",
        "users",
        ["logged_by_user_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index(
        op.f("ix_step_counts_logged_by_user_id"), "step_counts", ["logged_by_user_id"]
    )

    op.add_column("athletes", sa.Column("created_by_user_id", sa.UUID(), nullable=True))
    op.create_foreign_key(
        "fk_athletes_created_by_user_id_users",
        "athletes",
        "users",
        ["created_by_user_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index(op.f("ix_athletes_created_by_user_id"), "athletes", ["created_by_user_id"])
    # left() y no LIKE: en LIKE el "_" de "coach_" es comodin.
    op.execute(
        """
        UPDATE athletes AS a
        SET created_by_user_id = COALESCE(
            (
                SELECT c.coach_user_id
                FROM coach_athlete_assignments AS c
                WHERE c.athlete_id = a.athlete_id
                ORDER BY c.created_at_utc, c.id
                LIMIT 1
            ),
            (SELECT p.updated_by_user_id FROM athlete_plans AS p WHERE p.athlete_id = a.athlete_id)
        )
        WHERE left(a.athlete_id, 6) = 'coach_'
        """
    )

    op.add_column("food_products", sa.Column("client_ref", sa.String(length=64), nullable=True))
    op.create_index(
        "ix_food_products_creator_client_ref",
        "food_products",
        ["created_by_user_id", "client_ref"],
        unique=True,
        postgresql_where=sa.text("client_ref IS NOT NULL"),
    )


def downgrade() -> None:
    op.drop_index("ix_food_products_creator_client_ref", table_name="food_products")
    op.drop_column("food_products", "client_ref")

    op.drop_index(op.f("ix_athletes_created_by_user_id"), table_name="athletes")
    op.drop_constraint("fk_athletes_created_by_user_id_users", "athletes", type_="foreignkey")
    op.drop_column("athletes", "created_by_user_id")

    op.drop_index(op.f("ix_step_counts_logged_by_user_id"), table_name="step_counts")
    op.drop_constraint(
        "fk_step_counts_logged_by_user_id_users", "step_counts", type_="foreignkey"
    )
    op.drop_column("step_counts", "logged_by_user_id")
