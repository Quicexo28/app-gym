from __future__ import annotations

import uuid
from datetime import UTC, date, datetime

from sqlalchemy import Boolean, Date, DateTime, Enum, Float, ForeignKey, Integer, String, Text
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.auth.types import Plan, Role
from app.db.models import Base  # ajusta si tu Base está en otro módulo


def utcnow() -> datetime:
    return datetime.now(UTC)


class User(Base):
    __tablename__ = "users"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    email: Mapped[str] = mapped_column(String(320), unique=True, index=True, nullable=False)
    phone_number: Mapped[str | None] = mapped_column(String(24), unique=True, index=True, nullable=True)
    google_sub: Mapped[str | None] = mapped_column(String(255), unique=True, index=True, nullable=True)
    apple_sub: Mapped[str | None] = mapped_column(String(255), unique=True, index=True, nullable=True)
    # Refresh token de Sign in with Apple: solo sirve para revocarlo al borrar la cuenta.
    apple_refresh_token: Mapped[str | None] = mapped_column(Text, nullable=True)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)

    role: Mapped[Role] = mapped_column(
        Enum(Role, name="role_enum"), nullable=False, default=Role.USER
    )
    plan: Mapped[Plan] = mapped_column(
        Enum(Plan, name="plan_enum"), nullable=False, default=Plan.FREE
    )

    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    # Va en cada access token ("tv"); subirlo cierra todas las sesiones abiertas.
    token_version: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")

    # Consentimiento al crear la cuenta (Ley 1581): version de Terminos/Politica aceptada y
    # cuando (hora del servidor). NULL = cuenta creada sin registro de consentimiento.
    legal_version: Mapped[str | None] = mapped_column(String(32), nullable=True)
    legal_accepted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    created_at_utc: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at_utc: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    settings: Mapped[UserSettings] = relationship(back_populates="user", uselist=False)


class PasswordResetToken(Base):
    """Enlace de "recuperar contrasena". Se guarda solo el SHA-256 del token; usarlo borra la fila."""

    __tablename__ = "password_reset_tokens"

    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id"), index=True, nullable=False
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at_utc: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class UserSettings(Base):
    __tablename__ = "user_settings"

    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id"), primary_key=True
    )

    weight_unit: Mapped[str] = mapped_column(String(8), nullable=False, default="kg")  # kg | lb
    effort_mode: Mapped[str] = mapped_column(String(8), nullable=False, default="rpe")  # rpe | rir

    modules_enabled: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    profile_username: Mapped[str | None] = mapped_column(String(64), nullable=True)
    profile_bio: Mapped[str | None] = mapped_column(String(280), nullable=True)
    profile_display_name: Mapped[str | None] = mapped_column(String(64), nullable=True)
    profile_birth_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    profile_gender: Mapped[str | None] = mapped_column(String(16), nullable=True)
    profile_height_cm: Mapped[float | None] = mapped_column(Float, nullable=True)

    created_at_utc: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at_utc: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    user: Mapped[User] = relationship(back_populates="settings")
