"""Recuperar contrasena (`/api/v1/auth/password-reset/*`) contra Postgres real.

Mismo patron que test_account_deletion.py: esquema de `alembic upgrade head` en una
base temporal que se borra al terminar. Ningun correo sale: `send_email` se sustituye
por una lista y smtplib por un falso.
"""

from __future__ import annotations

import hashlib
import inspect
import logging
import os
import re
import smtplib
import subprocess
import sys
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from fastapi import BackgroundTasks
from fastapi.testclient import TestClient
from jose import jwt
from sqlalchemy import create_engine, select, text, update
from sqlalchemy.engine import make_url
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session, sessionmaker

import app.api.v1.endpoints.auth as auth_endpoint
import app.api.v1.endpoints.password_reset as reset
from app.auth import security
from app.auth.security import hash_password
from app.auth.types import Plan, Role
from app.core import mailer
from app.core.config import Settings
from app.db.engine import get_db
from app.db.models_auth import PasswordResetToken, User, UserSettings
from app.main import create_app

REPO_ROOT = Path(__file__).resolve().parents[1]
ADMIN_URL = os.getenv(
    "TEST_DATABASE_ADMIN_URL", "postgresql+psycopg://coach:coach@localhost:5432/postgres"
)
PUBLIC_URL = "https://alzo.example"
STATUS_URL = "/api/v1/auth/password-reset"
REQUEST_URL = "/api/v1/auth/password-reset/request"
CONFIRM_URL = "/api/v1/auth/password-reset/confirm"
OLD_PASSWORD = "Password123"
NEW_PASSWORD = "NuevaClave456"
LINK_RE = re.compile(r"https?://\S+")


@pytest.fixture(scope="module")
def pg_engine():
    admin = create_engine(
        ADMIN_URL, isolation_level="AUTOCOMMIT", connect_args={"connect_timeout": 3}
    )
    try:
        with admin.connect():
            pass
    except OperationalError:
        admin.dispose()
        pytest.skip(
            f"Postgres de pruebas no disponible en {make_url(ADMIN_URL).render_as_string()}"
        )

    name = f"coach_ai_pwreset_{uuid.uuid4().hex[:8]}"
    url = make_url(ADMIN_URL).set(database=name).render_as_string(hide_password=False)
    with admin.connect() as conn:
        conn.execute(text(f'CREATE DATABASE "{name}"'))
    engine = create_engine(url)
    try:
        subprocess.run(
            [sys.executable, "-m", "alembic", "upgrade", "head"],
            cwd=REPO_ROOT,
            env={**os.environ, "DATABASE_URL": url},
            check=True,
            capture_output=True,
        )
        yield engine
    finally:
        engine.dispose()
        with admin.connect() as conn:
            conn.execute(text(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))
        admin.dispose()


@pytest.fixture(autouse=True)
def fresh_limiters():
    # Los limitadores viven en el modulo y TestClient siempre llega como "testclient".
    limiters = [reset._REQUEST_LIMITER, reset._CONFIRM_LIMITER, reset._EMAIL_LIMITER]
    for limiter in [*limiters, auth_endpoint._LOGIN_LIMITER]:
        limiter._hits.clear()


@pytest.fixture
def smtp_on(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(reset.settings, "smtp_host", "smtp.example")
    monkeypatch.setattr(reset.settings, "smtp_from", "Alzo <no-responder@alzo.example>")
    monkeypatch.setattr(reset.settings, "public_web_url", f"{PUBLIC_URL}/")


@pytest.fixture
def outbox(monkeypatch: pytest.MonkeyPatch) -> list[tuple[str, str, str]]:
    sent: list[tuple[str, str, str]] = []

    def fake_send(_settings, *, to: str, subject: str, body: str) -> None:
        sent.append((to, subject, body))

    monkeypatch.setattr(reset, "send_email", fake_send)
    return sent


@pytest.fixture
def client(pg_engine, smtp_on, outbox, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    factory = sessionmaker(bind=pg_engine, autoflush=False)
    # La tarea de fondo abre su propia sesion: que use la base temporal.
    monkeypatch.setattr(reset, "SessionLocal", factory)

    def override_get_db():
        db = factory()
        try:
            yield db
        finally:
            db.close()

    app = create_app()
    app.dependency_overrides[get_db] = override_get_db
    return TestClient(app)


def _new_user(
    engine, *, google_sub: str | None = None, apple_sub: str | None = None, active: bool = True
) -> User:
    with Session(engine, expire_on_commit=False) as db:
        user = User(
            id=uuid.uuid4(),
            email=f"{uuid.uuid4().hex}@example.com",
            google_sub=google_sub,
            apple_sub=apple_sub,
            password_hash=hash_password(OLD_PASSWORD),
            role=Role.USER,
            plan=Plan.FREE,
            is_active=active,
        )
        db.add(user)
        db.flush()
        db.add(
            UserSettings(user_id=user.id, weight_unit="kg", effort_mode="rpe", modules_enabled={})
        )
        db.commit()
        return user


def _token_in(body: str) -> str:
    return LINK_RE.search(body).group(0).split("#token=", 1)[1]


def _request_token(client: TestClient, outbox: list, email: str) -> str:
    response = client.post(REQUEST_URL, json={"email": email})
    assert response.status_code == 202, response.text
    return _token_in(outbox[-1][2])


def _login(client: TestClient, email: str, password: str):
    return client.post("/api/v1/auth/login", json={"identifier": email, "password": password})


def _tokens_of(engine, user: User) -> list[PasswordResetToken]:
    with Session(engine) as db:
        return list(
            db.execute(
                select(PasswordResetToken).where(PasswordResetToken.user_id == user.id)
            ).scalars()
        )


def test_without_smtp_the_feature_is_off(monkeypatch: pytest.MonkeyPatch, outbox) -> None:
    monkeypatch.setattr(reset.settings, "smtp_host", None)
    monkeypatch.setattr(reset.settings, "smtp_from", "Alzo <no-responder@alzo.example>")
    client = TestClient(create_app())

    assert client.get(STATUS_URL).json() == {"enabled": False}
    assert client.post(REQUEST_URL, json={"email": "a@example.com"}).status_code == 503
    confirm = client.post(CONFIRM_URL, json={"token": "x" * 43, "new_password": NEW_PASSWORD})
    assert confirm.status_code == 503
    assert outbox == []


def test_smtp_needs_host_and_sender() -> None:
    assert not mailer.smtp_configured(Settings(smtp_host="smtp.example", smtp_from=None))
    assert not mailer.smtp_configured(Settings(smtp_host=None, smtp_from="a@example.com"))
    assert mailer.smtp_configured(Settings(smtp_host="smtp.example", smtp_from="a@example.com"))


class _FakeSMTP:
    instances: list[_FakeSMTP] = []

    def __init__(self, host, port, timeout=None, context=None):
        self.host, self.port, self.timeout, self.context = host, port, timeout, context
        self.calls: list = []
        _FakeSMTP.instances.append(self)

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.calls.append("quit")

    def starttls(self, context=None):
        self.calls.append(("starttls", context is not None))

    def login(self, user, password):
        self.calls.append(("login", user, password))

    def send_message(self, message):
        self.calls.append(("send", message))


@pytest.mark.parametrize(
    ("security_mode", "smtp_attr", "expected_calls"),
    [
        ("starttls", "SMTP", [("starttls", True), ("login", "user", "secret"), "send", "quit"]),
        ("ssl", "SMTP_SSL", [("login", "user", "secret"), "send", "quit"]),
    ],
)
def test_mailer_speaks_plain_smtp_with_tls(
    monkeypatch: pytest.MonkeyPatch, security_mode: str, smtp_attr: str, expected_calls: list
) -> None:
    _FakeSMTP.instances = []
    monkeypatch.setattr(mailer.smtplib, smtp_attr, _FakeSMTP)
    settings = Settings(
        smtp_host="smtp.example",
        smtp_port=2525,
        smtp_security=security_mode,
        smtp_username="user",
        smtp_password="secret",
        smtp_from="Alzo <no-responder@alzo.example>",
    )

    mailer.send_email(settings, to="ana@example.com", subject="Asunto", body="Hola")

    [smtp] = _FakeSMTP.instances
    assert (smtp.host, smtp.port, smtp.timeout) == (
        "smtp.example",
        2525,
        mailer.SMTP_TIMEOUT_SECONDS,
    )
    if security_mode == "ssl":
        assert smtp.context is not None
    calls = [
        call[0] if isinstance(call, tuple) and call[0] == "send" else call for call in smtp.calls
    ]
    assert calls == expected_calls
    message = next(call[1] for call in smtp.calls if isinstance(call, tuple) and call[0] == "send")
    assert message["To"] == "ana@example.com"
    assert message["From"] == "Alzo <no-responder@alzo.example>"
    assert message["Date"]
    assert message.get_content().strip() == "Hola"


def test_mailer_without_username_does_not_log_in(monkeypatch: pytest.MonkeyPatch) -> None:
    _FakeSMTP.instances = []
    monkeypatch.setattr(mailer.smtplib, "SMTP", _FakeSMTP)
    settings = Settings(smtp_host="smtp.example", smtp_from="a@example.com", smtp_username=None)

    mailer.send_email(settings, to="ana@example.com", subject="Asunto", body="Hola")

    assert not any(
        isinstance(call, tuple) and call[0] == "login" for call in _FakeSMTP.instances[0].calls
    )


def test_request_handler_never_looks_up_the_account(smtp_on) -> None:
    # Sin acceso a la base en el endpoint, la respuesta y su tiempo no dependen de la cuenta:
    # la busqueda va en la tarea que corre despues de responder.
    assert "db" not in inspect.signature(reset.request_password_reset).parameters

    replies = []
    for email in ("existe@example.com", "Nadie@Example.com"):
        background = BackgroundTasks()
        replies.append(
            reset.request_password_reset(reset.PasswordResetRequest(email=email), background)
        )
        [task] = background.tasks
        assert task.func is reset._send_reset_email
        assert task.args == (email.lower(),)
    assert replies == [{"ok": True}, {"ok": True}]


def test_response_is_identical_for_every_kind_of_account(client, pg_engine, outbox) -> None:
    password_user = _new_user(pg_engine)
    google_user = _new_user(pg_engine, google_sub=f"g-{uuid.uuid4().hex}")
    inactive_user = _new_user(pg_engine, active=False)
    emails = [password_user.email, google_user.email, inactive_user.email, "nadie@example.com"]

    replies = [client.post(REQUEST_URL, json={"email": email}) for email in emails]

    assert {(r.status_code, r.content) for r in replies} == {(202, b'{"ok":true}')}
    # Solo las cuentas activas reciben correo; la inexistente y la inactiva, nada.
    assert [to for to, _, _ in outbox] == [password_user.email, google_user.email]


def test_link_uses_configured_url_and_only_the_hash_is_stored(client, pg_engine, outbox) -> None:
    user = _new_user(pg_engine)

    response = client.post(
        REQUEST_URL,
        json={"email": user.email.upper()},
        headers={"Host": "evil.example", "X-Forwarded-Host": "evil.example"},
    )

    assert response.status_code == 202
    [(to, subject, body)] = outbox
    assert to == user.email
    assert "contraseña" in subject
    link = LINK_RE.search(body).group(0)
    # Token en el fragmento: el navegador no lo manda al servidor (ni a sus logs).
    assert link.startswith(f"{PUBLIC_URL}/restablecer-clave#token=")
    assert "evil.example" not in body
    token = _token_in(body)
    assert len(token) >= 43

    [row] = _tokens_of(pg_engine, user)
    assert row.token_hash == hashlib.sha256(token.encode()).hexdigest()
    assert token not in row.token_hash
    assert row.expires_at - row.created_at_utc == timedelta(minutes=30)


def test_new_password_works_and_the_link_is_single_use(client, pg_engine, outbox) -> None:
    user = _new_user(pg_engine)
    token = _request_token(client, outbox, user.email)

    first = client.post(CONFIRM_URL, json={"token": token, "new_password": NEW_PASSWORD})
    second = client.post(CONFIRM_URL, json={"token": token, "new_password": "OtraClave789"})

    assert first.status_code == 200, first.text
    assert second.status_code == 400
    assert second.json()["detail"] == reset.INVALID_TOKEN
    assert _login(client, user.email, NEW_PASSWORD).status_code == 200
    assert _login(client, user.email, OLD_PASSWORD).status_code == 401
    assert _login(client, user.email, "OtraClave789").status_code == 401
    assert _tokens_of(pg_engine, user) == []


def test_expired_link_is_rejected(client, pg_engine, outbox) -> None:
    user = _new_user(pg_engine)
    token = _request_token(client, outbox, user.email)
    with Session(pg_engine) as db:
        db.execute(
            update(PasswordResetToken)
            .where(PasswordResetToken.user_id == user.id)
            .values(expires_at=datetime.now(UTC) - timedelta(seconds=1))
        )
        db.commit()

    response = client.post(CONFIRM_URL, json={"token": token, "new_password": NEW_PASSWORD})

    assert response.status_code == 400
    assert response.json()["detail"] == reset.INVALID_TOKEN
    assert _login(client, user.email, OLD_PASSWORD).status_code == 200


def test_unknown_token_is_rejected(client) -> None:
    response = client.post(CONFIRM_URL, json={"token": "x" * 43, "new_password": NEW_PASSWORD})

    assert response.status_code == 400
    assert response.json()["detail"] == reset.INVALID_TOKEN


def test_only_the_latest_link_works(client, pg_engine, outbox) -> None:
    user = _new_user(pg_engine)
    old_token = _request_token(client, outbox, user.email)
    new_token = _request_token(client, outbox, user.email)

    assert (
        client.post(
            CONFIRM_URL, json={"token": old_token, "new_password": NEW_PASSWORD}
        ).status_code
        == 400
    )
    assert (
        client.post(
            CONFIRM_URL, json={"token": new_token, "new_password": NEW_PASSWORD}
        ).status_code
        == 200
    )


def test_deactivated_account_cannot_use_its_link(client, pg_engine, outbox) -> None:
    user = _new_user(pg_engine)
    token = _request_token(client, outbox, user.email)
    with Session(pg_engine) as db:
        db.execute(update(User).where(User.id == user.id).values(is_active=False))
        db.commit()

    response = client.post(CONFIRM_URL, json={"token": token, "new_password": NEW_PASSWORD})

    assert response.status_code == 400
    with Session(pg_engine) as db:
        assert db.get(User, user.id).token_version == 0


def test_new_password_closes_open_sessions(client, pg_engine, outbox) -> None:
    user = _new_user(pg_engine)
    old_session = _login(client, user.email, OLD_PASSWORD).json()["token"]["access_token"]
    old_headers = {"Authorization": f"Bearer {old_session}"}
    assert client.get("/api/v1/me", headers=old_headers).status_code == 200

    token = _request_token(client, outbox, user.email)
    assert (
        client.post(CONFIRM_URL, json={"token": token, "new_password": NEW_PASSWORD}).status_code
        == 200
    )

    assert client.get("/api/v1/me", headers=old_headers).status_code == 401
    new_session = _login(client, user.email, NEW_PASSWORD).json()["token"]["access_token"]
    assert (
        client.get("/api/v1/me", headers={"Authorization": f"Bearer {new_session}"}).status_code
        == 200
    )


def test_tokens_issued_before_this_change_still_work_until_a_reset(client, pg_engine) -> None:
    user = _new_user(pg_engine)
    now = int(datetime.now(UTC).timestamp())
    legacy = jwt.encode(
        {"sub": str(user.id), "role": "user", "plan": "free", "iat": now, "exp": now + 600},
        security.JWT_SECRET,
        algorithm=security.JWT_ALG,
    )
    headers = {"Authorization": f"Bearer {legacy}"}
    assert client.get("/api/v1/me", headers=headers).status_code == 200

    with Session(pg_engine) as db:
        db.execute(
            update(User).where(User.id == user.id).values(token_version=User.token_version + 1)
        )
        db.commit()

    assert client.get("/api/v1/me", headers=headers).status_code == 401


@pytest.mark.parametrize("provider", ["Google", "Apple"])
def test_google_or_apple_accounts_get_no_link(client, pg_engine, outbox, provider: str) -> None:
    sub = f"sub-{uuid.uuid4().hex}"
    user = _new_user(
        pg_engine,
        google_sub=sub if provider == "Google" else None,
        apple_sub=sub if provider == "Apple" else None,
    )

    response = client.post(REQUEST_URL, json={"email": user.email})

    assert response.status_code == 202
    [(to, _, body)] = outbox
    assert to == user.email
    assert provider in body
    assert "#token=" not in body and not LINK_RE.search(body)
    assert _tokens_of(pg_engine, user) == []


def test_requests_are_limited_per_ip(client) -> None:
    replies = [client.post(REQUEST_URL, json={"email": f"n{i}@example.com"}) for i in range(6)]

    assert [r.status_code for r in replies] == [202] * 5 + [429]


def test_confirm_is_limited_per_ip(client) -> None:
    replies = [
        client.post(CONFIRM_URL, json={"token": "x" * 43, "new_password": NEW_PASSWORD})
        for _ in range(11)
    ]

    assert [r.status_code for r in replies] == [400] * 10 + [429]


def test_per_email_limit_is_silent(client, pg_engine, outbox) -> None:
    user = _new_user(pg_engine)

    replies = [client.post(REQUEST_URL, json={"email": user.email}) for _ in range(4)]

    # La respuesta no cambia (no revela nada), pero el cuarto correo no sale.
    assert [r.status_code for r in replies] == [202] * 4
    assert len(outbox) == 3


def test_token_never_reaches_the_logs(
    client, pg_engine, outbox, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    user = _new_user(pg_engine)
    with caplog.at_level(logging.DEBUG):
        token = _request_token(client, outbox, user.email)
        client.post(CONFIRM_URL, json={"token": token, "new_password": NEW_PASSWORD})

        # Si el servidor SMTP falla, el error puede citar el mensaje: solo se registra el tipo.
        bodies: list[str] = []

        def failing_send(_settings, *, to: str, subject: str, body: str) -> None:
            bodies.append(body)
            raise smtplib.SMTPDataError(554, f"rechazado: {body}".encode())

        monkeypatch.setattr(reset, "send_email", failing_send)
        assert client.post(REQUEST_URL, json={"email": user.email}).status_code == 202

    failed_token = _token_in(bodies[0])
    assert "Password reset email not sent (SMTPDataError)" in caplog.text
    assert token not in caplog.text
    assert failed_token not in caplog.text
    assert user.email not in caplog.text
