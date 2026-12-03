"""Recuperar contrasena por correo.

- La respuesta a `/request` es la misma exista o no la cuenta: el endpoint no toca la base.
  Buscar la cuenta, crear el token y enviar el correo corre en una tarea despues de responder.
- Token aleatorio de 256 bits y un solo uso; en la base solo su SHA-256; caduca en 30 minutos.
- El enlace sale de PUBLIC_WEB_URL (nunca de la cabecera Host) y lleva el token tras `#`:
  esa parte no llega al servidor web, asi que no queda en sus logs ni en el Referer.
- Cuentas con Google/Apple: reciben un correo sin enlace que les dice con que boton entrar.
- Cambiar la contrasena sube `users.token_version` y cierra las sesiones abiertas.
"""

from __future__ import annotations

import hashlib
import logging
import secrets
from datetime import UTC, datetime, timedelta
from typing import Annotated

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import delete, or_, select, update
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.api.v1.endpoints.auth import _normalize_email
from app.auth.security import hash_password
from app.core.config import Settings
from app.core.mailer import send_email, smtp_configured
from app.core.rate_limit import SlidingWindowRateLimiter, rate_limit_dependency
from app.db.engine import SessionLocal, get_db
from app.db.models_auth import PasswordResetToken, User

router = APIRouter(prefix="/auth/password-reset", tags=["auth"])
settings = Settings()
logger = logging.getLogger(__name__)

RESET_TOKEN_TTL = timedelta(minutes=30)
# Ruta publica del frontend que lee el token del fragmento.
RESET_PAGE_PATH = "/restablecer-clave"
NOT_AVAILABLE = "Password reset is not available."
INVALID_TOKEN = "Invalid or expired reset token."

_REQUEST_LIMITER = SlidingWindowRateLimiter(max_requests=5, window_seconds=15 * 60)
_CONFIRM_LIMITER = SlidingWindowRateLimiter(max_requests=10, window_seconds=15 * 60)
# Por correo destino: frena el envio masivo a una persona desde muchas IPs. Al pasarse no
# se envia nada, pero la respuesta no cambia (no revela si la cuenta existe).
_EMAIL_LIMITER = SlidingWindowRateLimiter(max_requests=3, window_seconds=60 * 60)
request_rate_limit = rate_limit_dependency(_REQUEST_LIMITER, "password-reset-request")
confirm_rate_limit = rate_limit_dependency(_CONFIRM_LIMITER, "password-reset-confirm")


class PasswordResetStatus(BaseModel):
    enabled: bool


class PasswordResetRequest(BaseModel):
    email: str = Field(min_length=3, max_length=320)


class PasswordResetConfirm(BaseModel):
    token: str = Field(min_length=20, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _require_enabled() -> None:
    if not smtp_configured(settings):
        raise HTTPException(status_code=503, detail=NOT_AVAILABLE)


def _reset_link_email(token: str) -> tuple[str, str]:
    link = f"{settings.public_web_url.rstrip('/')}{RESET_PAGE_PATH}#token={token}"
    minutes = int(RESET_TOKEN_TTL.total_seconds() // 60)
    return (
        f"Restablece tu contraseña de {settings.app_name}",
        f"Recibimos una solicitud para cambiar la contraseña de tu cuenta de {settings.app_name}.\n\n"
        f"Abre este enlace para elegir una nueva. Caduca en {minutes} minutos y sirve una sola vez:\n"
        f"{link}\n\n"
        "Al cambiarla se cierran las sesiones abiertas en todos tus dispositivos.\n"
        "Si no lo pediste, ignora este correo: tu contraseña no cambia.\n",
    )


def _social_account_email(user: User) -> tuple[str, str]:
    providers = " o ".join(
        name for name, sub in (("Google", user.google_sub), ("Apple", user.apple_sub)) if sub
    )
    return (
        f"Cómo entrar a tu cuenta de {settings.app_name}",
        f"Recibimos una solicitud para cambiar la contraseña de tu cuenta de {settings.app_name}.\n\n"
        f"Tu cuenta entra con {providers}: no necesitas contraseña. "
        f"En la pantalla de inicio usa el botón de {providers}.\n\n"
        "Si no lo pediste, ignora este correo.\n",
    )


def _send_reset_email(email: str) -> None:
    """Corre despues de responder: busca la cuenta, crea el token y envia el correo."""
    try:
        with SessionLocal() as db:
            user = db.execute(select(User).where(User.email == email)).scalar_one_or_none()
            if user is None or not user.is_active:
                return
            if user.google_sub or user.apple_sub:
                subject, body = _social_account_email(user)
            else:
                token = secrets.token_urlsafe(32)
                now = datetime.now(UTC)
                # Solo vale el ultimo enlace; de paso se borran los caducados de todos.
                db.execute(
                    delete(PasswordResetToken).where(
                        or_(
                            PasswordResetToken.user_id == user.id,
                            PasswordResetToken.expires_at <= now,
                        )
                    )
                )
                db.add(
                    PasswordResetToken(
                        token_hash=_hash_token(token),
                        user_id=user.id,
                        expires_at=now + RESET_TOKEN_TTL,
                        created_at_utc=now,
                    )
                )
                db.commit()
                subject, body = _reset_link_email(token)
        send_email(settings, to=email, subject=subject, body=body)
    # smtplib.SMTPException hereda de OSError.
    except (SQLAlchemyError, OSError) as err:
        # Solo el tipo: el detalle puede llevar el correo, el enlace o parametros SQL.
        logger.warning("Password reset email not sent (%s).", type(err).__name__)


@router.get("", response_model=PasswordResetStatus)
def password_reset_status() -> PasswordResetStatus:
    return PasswordResetStatus(enabled=smtp_configured(settings))


@router.post("/request", status_code=202, dependencies=[Depends(request_rate_limit)])
def request_password_reset(payload: PasswordResetRequest, background: BackgroundTasks) -> dict:
    _require_enabled()
    email = _normalize_email(payload.email)
    if _EMAIL_LIMITER.allow(f"password-reset-email:{email}"):
        background.add_task(_send_reset_email, email)
    return {"ok": True}


@router.post("/confirm", dependencies=[Depends(confirm_rate_limit)])
def confirm_password_reset(
    payload: PasswordResetConfirm,
    db: Annotated[Session, Depends(get_db)],
) -> dict:
    _require_enabled()
    # Borrar la fila consume el token: dos usos a la vez no pueden ganar ambos.
    user_id = db.execute(
        delete(PasswordResetToken)
        .where(
            PasswordResetToken.token_hash == _hash_token(payload.token),
            PasswordResetToken.expires_at > datetime.now(UTC),
        )
        .returning(PasswordResetToken.user_id)
    ).scalar_one_or_none()
    if user_id is None:
        raise HTTPException(status_code=400, detail=INVALID_TOKEN)

    changed = db.execute(
        update(User)
        .where(User.id == user_id, User.is_active.is_(True))
        .values(
            password_hash=hash_password(payload.new_password),
            token_version=User.token_version + 1,
        )
    ).rowcount
    if not changed:
        db.rollback()
        raise HTTPException(status_code=400, detail=INVALID_TOKEN)

    db.execute(delete(PasswordResetToken).where(PasswordResetToken.user_id == user_id))
    db.commit()
    return {"ok": True}
