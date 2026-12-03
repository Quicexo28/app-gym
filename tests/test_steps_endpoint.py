"""Pasos por dia (`/api/v1/steps`): validacion, acceso, idempotencia y choque de origenes.

Los tests de endpoint usan Postgres real (el guardado es un INSERT ... ON CONFLICT) con la
misma base temporal que `test_account_deletion.py`; si Postgres no responde, se saltan.
"""

from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, timedelta

import pytest
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

# Fixtures y fabricas de la base temporal (pytest las registra al importarlas).
from test_account_deletion import _auth_headers, _client, _new_user, pg_engine, pg_url  # noqa: F401

from app.api.v1.endpoints.steps import (
    MAX_BATCH_DAYS,
    MAX_STEPS_PER_DAY,
    StepsUpsertRequest,
    latest_allowed_day,
    resolve_day,
)
from app.auth.athlete_access import personal_athlete_id_for_user
from app.auth.security import hash_password
from app.auth.types import Plan, Role
from app.db.models import Athlete, CoachAthleteAssignment, StepCount
from app.db.models_auth import User

DAY = date(2026, 11, 20)


def _batch(source: str = "manual", days: list[tuple[date, int]] | None = None) -> dict:
    return {
        "athlete_id": "athlete_1",
        "source": source,
        "days": [
            {"date": d.isoformat(), "steps": s}
            for d, s in (days if days is not None else [(DAY, 8000)])
        ],
    }


# ---------------------------------------------------------------------------
# Reglas puras
# ---------------------------------------------------------------------------


def test_resolve_day_shows_manual_over_synced() -> None:
    assert resolve_day({"manual": 7000, "synced": 9100}) == (7000, "manual")
    assert resolve_day({"synced": 9100}) == (9100, "synced")
    assert resolve_day({"manual": 0}) == (0, "manual")


def test_latest_allowed_day_follows_utc_plus_14() -> None:
    # 09:59 UTC son las 23:59 en UTC+14: todavia es el mismo dia en todo el mundo.
    assert latest_allowed_day(datetime(2026, 11, 27, 9, 59, tzinfo=UTC)) == date(2026, 11, 27)
    # 10:00 UTC: en UTC+14 ya es el dia siguiente.
    assert latest_allowed_day(datetime(2026, 11, 27, 10, 0, tzinfo=UTC)) == date(2026, 11, 28)


@pytest.mark.parametrize("steps", [0, MAX_STEPS_PER_DAY])
def test_batch_accepts_step_limits(steps: int) -> None:
    payload = StepsUpsertRequest(**_batch(days=[(DAY, steps)]))
    assert payload.days[0].steps == steps


@pytest.mark.parametrize("steps", [-1, MAX_STEPS_PER_DAY + 1, 8432.5])
def test_batch_rejects_out_of_range_or_fractional_steps(steps: float) -> None:
    with pytest.raises(ValidationError):
        StepsUpsertRequest(**_batch(days=[(DAY, steps)]))


def test_batch_accepts_today_and_rejects_the_future() -> None:
    today_utc = datetime.now(UTC).date()
    StepsUpsertRequest(**_batch(days=[(today_utc, 100)]))
    with pytest.raises(ValidationError, match="future"):
        StepsUpsertRequest(**_batch(days=[(today_utc + timedelta(days=2), 100)]))


def test_batch_rejects_dates_before_2000() -> None:
    with pytest.raises(ValidationError, match="2000-01-01"):
        StepsUpsertRequest(**_batch(days=[(date(1999, 12, 31), 100)]))


def test_batch_rejects_repeated_dates() -> None:
    # Quedarse con uno de los dos valores perderia el otro en silencio.
    with pytest.raises(ValidationError, match="repeated: 2026-11-20"):
        StepsUpsertRequest(**_batch(days=[(DAY, 100), (DAY, 200)]))


def test_batch_size_limits() -> None:
    with pytest.raises(ValidationError):
        StepsUpsertRequest(**_batch(days=[]))
    first = date(2025, 1, 1)
    full = [(first + timedelta(days=i), 1000) for i in range(MAX_BATCH_DAYS)]
    StepsUpsertRequest(**_batch(days=full))
    with pytest.raises(ValidationError):
        StepsUpsertRequest(**_batch(days=[*full, (first + timedelta(days=MAX_BATCH_DAYS), 1000)]))


def test_batch_rejects_unknown_source() -> None:
    with pytest.raises(ValidationError):
        StepsUpsertRequest(**_batch(source="watch"))


# ---------------------------------------------------------------------------
# Endpoints contra Postgres
# ---------------------------------------------------------------------------


@pytest.fixture
def client(pg_engine):  # noqa: F811
    return _client(pg_engine)


@pytest.fixture
def athlete(pg_engine) -> User:  # noqa: F811
    with Session(pg_engine, expire_on_commit=False) as db:
        user = _new_user(db)
        db.commit()
        return user


def _put(
    client,
    user: User,
    source: str,
    days: list[tuple[date, int]],
    athlete_id: str | None = None,
    headers=None,
):
    body = _batch(source, days)
    body["athlete_id"] = athlete_id or personal_athlete_id_for_user(user)
    return client.put(
        "/api/v1/steps", json=body, headers={**_auth_headers(user), **(headers or {})}
    )


def _get(client, user: User, start: date, end: date, athlete_id: str | None = None, headers=None):
    aid = athlete_id or personal_athlete_id_for_user(user)
    return client.get(
        f"/api/v1/steps/{aid}",
        params={"from": start.isoformat(), "to": end.isoformat()},
        headers={**_auth_headers(user), **(headers or {})},
    )


def _delete(client, user: User, day: date, source: str, athlete_id: str | None = None):
    aid = athlete_id or personal_athlete_id_for_user(user)
    return client.delete(
        f"/api/v1/steps/{aid}/{day.isoformat()}",
        params={"source": source},
        headers=_auth_headers(user),
    )


def _rows(engine, athlete_id: str) -> list[tuple[date, str, int, datetime]]:
    with Session(engine) as db:
        rows = db.execute(
            select(StepCount)
            .where(StepCount.athlete_id == athlete_id)
            .order_by(StepCount.day, StepCount.source)
        ).scalars()
        return [(r.day, r.source, r.steps, r.updated_at_utc) for r in rows]


def test_same_batch_twice_leaves_the_same_state(client, athlete, pg_engine) -> None:  # noqa: F811
    days = [(DAY, 8000), (DAY + timedelta(days=1), 9500)]
    first = _put(client, athlete, "synced", days)
    rows_after_first = _rows(pg_engine, personal_athlete_id_for_user(athlete))
    second = _put(client, athlete, "synced", days)

    assert first.status_code == 200, first.text
    assert second.json() == first.json()
    # Ni duplica filas ni toca las existentes (misma fecha de cambio).
    assert _rows(pg_engine, personal_athlete_id_for_user(athlete)) == rows_after_first
    assert [(d, s, n) for d, s, n, _ in rows_after_first] == [
        (DAY, "synced", 8000),
        (DAY + timedelta(days=1), "synced", 9500),
    ]


def test_sync_never_overwrites_manual_and_manual_wins(client, athlete, pg_engine) -> None:  # noqa: F811
    assert _put(client, athlete, "manual", [(DAY, 7000)]).status_code == 200
    response = _put(client, athlete, "synced", [(DAY, 9100)])

    assert response.json()["days"] == [
        {
            "date": "2026-11-20",
            "steps": 7000,
            "source": "manual",
            "manual_steps": 7000,
            "synced_steps": 9100,
        }
    ]
    # El telefono recuenta: solo cambia su propio dato.
    _put(client, athlete, "synced", [(DAY, 9300)])
    day = _get(client, athlete, DAY, DAY).json()["days"][0]
    assert (day["steps"], day["manual_steps"], day["synced_steps"]) == (7000, 7000, 9300)


def test_manual_after_sync_keeps_the_synced_value(client, athlete) -> None:
    _put(client, athlete, "synced", [(DAY, 9100)])
    response = _put(client, athlete, "manual", [(DAY, 5000)])

    assert response.json()["days"][0] == {
        "date": "2026-11-20",
        "steps": 5000,
        "source": "manual",
        "manual_steps": 5000,
        "synced_steps": 9100,
    }


def test_deleting_manual_shows_the_synced_value_again(client, athlete) -> None:
    _put(client, athlete, "synced", [(DAY, 9100)])
    _put(client, athlete, "manual", [(DAY, 5000)])

    response = _delete(client, athlete, DAY, "manual")

    assert response.status_code == 200, response.text
    assert _get(client, athlete, DAY, DAY).json()["days"] == [
        {
            "date": "2026-11-20",
            "steps": 9100,
            "source": "synced",
            "manual_steps": None,
            "synced_steps": 9100,
        }
    ]
    assert _delete(client, athlete, DAY, "manual").status_code == 404


def test_zero_steps_is_data_and_missing_days_are_absent(client, athlete) -> None:
    _put(client, athlete, "manual", [(DAY, 0), (DAY + timedelta(days=2), 4000)])

    body = _get(client, athlete, DAY, DAY + timedelta(days=6)).json()

    assert body["from_date"] == "2026-11-20" and body["to_date"] == "2026-11-26"
    assert [(d["date"], d["steps"]) for d in body["days"]] == [
        ("2026-11-20", 0),
        ("2026-11-22", 4000),
    ]


def test_get_validates_the_range(client, athlete) -> None:
    assert _get(client, athlete, DAY, DAY - timedelta(days=1)).status_code == 400
    assert _get(client, athlete, DAY - timedelta(days=366), DAY).status_code == 400
    assert _get(client, athlete, DAY - timedelta(days=365), DAY).status_code == 200


def test_put_rejects_future_dates_over_http(client, athlete) -> None:
    future = datetime.now(UTC).date() + timedelta(days=2)
    response = _put(client, athlete, "manual", [(future, 100)])
    assert response.status_code == 422


def test_put_creates_the_athlete_row_for_a_new_account(client, pg_engine) -> None:  # noqa: F811
    with Session(pg_engine, expire_on_commit=False) as db:
        user = User(
            id=uuid.uuid4(),
            email=f"{uuid.uuid4().hex}@example.com",
            password_hash=hash_password("Password123"),
            role=Role.USER,
            plan=Plan.FREE,
            is_active=True,
        )
        db.add(user)
        db.commit()

    response = _put(client, user, "manual", [(DAY, 1234)])

    assert response.status_code == 200, response.text
    with Session(pg_engine) as db:
        assert db.get(Athlete, personal_athlete_id_for_user(user)) is not None


def test_other_users_cannot_read_write_or_delete(client, athlete, pg_engine) -> None:  # noqa: F811
    _put(client, athlete, "manual", [(DAY, 7000)])
    with Session(pg_engine, expire_on_commit=False) as db:
        intruder = _new_user(db)
        db.commit()
    target = personal_athlete_id_for_user(athlete)

    assert _get(client, intruder, DAY, DAY, athlete_id=target).status_code == 403
    assert _put(client, intruder, "manual", [(DAY, 1)], athlete_id=target).status_code == 403
    assert _delete(client, intruder, DAY, "manual", athlete_id=target).status_code == 403
    assert [(d, s, n) for d, s, n, _ in _rows(pg_engine, target)] == [(DAY, "manual", 7000)]


def test_assigned_coach_needs_coach_view_to_write(client, athlete, pg_engine) -> None:  # noqa: F811
    target = personal_athlete_id_for_user(athlete)
    with Session(pg_engine, expire_on_commit=False) as db:
        coach = _new_user(db, role=Role.COACH, plan=Plan.COACH)
        db.add(CoachAthleteAssignment(coach_user_id=coach.id, athlete_id=target))
        db.commit()
    coach_view = {"X-App-Coach-View": "1"}

    assert _put(client, coach, "manual", [(DAY, 6000)], athlete_id=target).status_code == 403
    assert (
        _put(
            client, coach, "manual", [(DAY, 6000)], athlete_id=target, headers=coach_view
        ).status_code
        == 200
    )
    days = _get(client, coach, DAY, DAY, athlete_id=target, headers=coach_view).json()["days"]
    assert days[0]["steps"] == 6000


def _logged_by(engine, athlete_id: str) -> dict[str, uuid.UUID | None]:
    with Session(engine) as db:
        rows = db.execute(select(StepCount).where(StepCount.athlete_id == athlete_id)).scalars()
        return {r.source: r.logged_by_user_id for r in rows}


def test_coach_writes_only_manual_steps_on_an_athlete(client, athlete, pg_engine) -> None:  # noqa: F811
    """El dato del telefono es de la persona: su coach no lo escribe ni lo borra."""
    target = personal_athlete_id_for_user(athlete)
    with Session(pg_engine, expire_on_commit=False) as db:
        coach = _new_user(db, role=Role.COACH, plan=Plan.COACH)
        db.add(CoachAthleteAssignment(coach_user_id=coach.id, athlete_id=target))
        db.commit()
    coach_view = {"X-App-Coach-View": "1"}
    _put(client, athlete, "synced", [(DAY, 9100)])

    denied = _put(client, coach, "synced", [(DAY, 1)], athlete_id=target, headers=coach_view)
    denied_delete = client.delete(
        f"/api/v1/steps/{target}/{DAY.isoformat()}",
        params={"source": "synced"},
        headers={**_auth_headers(coach), **coach_view},
    )
    manual = _put(client, coach, "manual", [(DAY, 6000)], athlete_id=target, headers=coach_view)

    assert denied.status_code == 403
    assert denied_delete.status_code == 403
    assert manual.status_code == 200, manual.text
    # El dato del telefono sigue intacto, y cada fila sabe quien la escribio.
    assert [(s, n) for _, s, n, _ in _rows(pg_engine, target)] == [("manual", 6000), ("synced", 9100)]
    assert _logged_by(pg_engine, target) == {"manual": coach.id, "synced": athlete.id}


def test_coach_can_sync_phone_steps_to_own_profile(client, pg_engine) -> None:  # noqa: F811
    with Session(pg_engine, expire_on_commit=False) as db:
        coach = _new_user(db, role=Role.COACH, plan=Plan.COACH)
        db.commit()

    response = _put(client, coach, "synced", [(DAY, 4000)], headers={"X-App-Coach-View": "1"})

    assert response.status_code == 200, response.text
    assert _delete(client, coach, DAY, "synced").status_code == 200


def test_rewriting_a_value_records_the_new_writer(client, athlete, pg_engine) -> None:  # noqa: F811
    target = personal_athlete_id_for_user(athlete)
    with Session(pg_engine, expire_on_commit=False) as db:
        coach = _new_user(db, role=Role.COACH, plan=Plan.COACH)
        db.add(CoachAthleteAssignment(coach_user_id=coach.id, athlete_id=target))
        db.commit()
    coach_view = {"X-App-Coach-View": "1"}

    _put(client, athlete, "manual", [(DAY, 5000)])
    # Mismo valor: la fila no cambia, tampoco su autor.
    _put(client, coach, "manual", [(DAY, 5000)], athlete_id=target, headers=coach_view)
    assert _logged_by(pg_engine, target) == {"manual": athlete.id}

    _put(client, coach, "manual", [(DAY, 5200)], athlete_id=target, headers=coach_view)
    assert _logged_by(pg_engine, target) == {"manual": coach.id}
