"""add_password_reset

Revision ID: 9500b468afad
Revises: cef12f10765e
Create Date: 2026-12-02 12:00:00.000000

Recuperar contrasena por correo. `password_reset_tokens` guarda solo el SHA-256
del token del enlace, con caducidad; usarlo borra la fila (un solo uso).
`users.token_version` va dentro de cada access token: subirlo al cambiar la
contrasena invalida las sesiones abiertas. Las cuentas existentes quedan en 0,
igual que los tokens ya emitidos (sin el claim).
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "9500b468afad"
down_revision: Union[str, Sequence[str], None] = "cef12f10765e"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column("token_version", sa.Integer(), nullable=False, server_default="0"),
    )
    op.create_table(
        "password_reset_tokens",
        sa.Column("token_hash", sa.String(length=64), nullable=False),
        sa.Column("user_id", sa.UUID(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_at_utc", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"]),
        sa.PrimaryKeyConstraint("token_hash"),
    )
    op.create_index(op.f("ix_password_reset_tokens_user_id"), "password_reset_tokens", ["user_id"])


def downgrade() -> None:
    op.drop_index(op.f("ix_password_reset_tokens_user_id"), table_name="password_reset_tokens")
    op.drop_table("password_reset_tokens")
    op.drop_column("users", "token_version")
