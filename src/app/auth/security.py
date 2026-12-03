from __future__ import annotations

import os
from datetime import UTC, datetime, timedelta
from typing import Any

from jose import JWTError, jwt
from passlib.context import CryptContext
from passlib.exc import UnknownHashError

from app.auth.types import Plan, Role

# Use a pure-passlib hasher to avoid bcrypt backend incompatibilities in local/dev.
PWD_CONTEXT = CryptContext(schemes=["pbkdf2_sha256"], deprecated="auto")

INSECURE_DEFAULT_SECRET = "dev-insecure-change-me"

JWT_SECRET = os.environ.get("JWT_SECRET", INSECURE_DEFAULT_SECRET)
JWT_ALG = os.environ.get("JWT_ALG", "HS256")
ACCESS_TOKEN_MIN = int(os.environ.get("ACCESS_TOKEN_MIN", "1440"))


def assert_secret_is_safe(env: str) -> None:
    """Falla al arrancar si el secreto JWT es el default fuera de dev.

    Sin esto, cualquier despliegue que olvide JWT_SECRET acepta tokens forjados.
    """
    if env.strip().lower() in {"dev", "development", "test"}:
        return
    if JWT_SECRET == INSECURE_DEFAULT_SECRET or len(JWT_SECRET) < 16:
        raise RuntimeError(
            "JWT_SECRET inseguro: define una clave fuerte (>=16 chars) via variable de entorno "
            "antes de arrancar fuera de dev."
        )


def hash_password(password: str) -> str:
    return PWD_CONTEXT.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return PWD_CONTEXT.verify(password, password_hash)
    except (UnknownHashError, ValueError, TypeError):
        return False


def create_access_token(*, sub: str, role: Role, plan: Plan, token_version: int = 0) -> str:
    now = datetime.now(UTC)
    exp = now + timedelta(minutes=ACCESS_TOKEN_MIN)
    payload: dict[str, Any] = {
        "sub": sub,
        "role": role.value,
        "plan": plan.value,
        # users.token_version al emitirlo; si cambia (nueva contrasena) el token deja de valer.
        "tv": token_version,
        "iat": int(now.timestamp()),
        "exp": int(exp.timestamp()),
    }
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALG)


def decode_token(token: str) -> dict[str, Any]:
    try:
        return jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALG])
    except JWTError as err:
        raise ValueError("invalid_token") from err
