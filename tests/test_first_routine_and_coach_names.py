"""Primera rutina de una cuenta nueva y nombres de atletas, contra Postgres real (con FKs)."""

from __future__ import annotations

import uuid

from sqlalchemy.orm import Session

from app.auth.athlete_access import personal_athlete_id_for_user
from app.auth.security import create_access_token, hash_password
from app.auth.types import Plan, Role
from app.auth.view_scopes import COACH_VIEW_HEADER
from app.db.models import Athlete, CoachAthleteAssignment, CoachReport, CoachReportKind
from app.db.models_auth import User, UserSettings
from tests.test_account_deletion import _client, pg_engine, pg_url  # noqa: F401 (fixtures)


def _account(db: Session, *, role=Role.USER, plan=Plan.FREE, name: str | None = None) -> User:
    user = User(
        id=uuid.uuid4(),
        email=f"{uuid.uuid4().hex}@example.com",
        password_hash=hash_password("Password123"),
        role=role,
        plan=plan,
        is_active=True,
    )
    db.add(user)
    db.flush()
    db.add(
        UserSettings(
            user_id=user.id,
            weight_unit="kg",
            effort_mode="rpe",
            modules_enabled={},
            profile_display_name=name,
        )
    )
    db.flush()
    return user


def _headers(user: User, **extra: str) -> dict[str, str]:
    token = create_access_token(sub=str(user.id), role=user.role, plan=user.plan)
    return {"Authorization": f"Bearer {token}", **extra}


def test_new_account_saves_its_first_routine(pg_engine):  # noqa: F811
    with Session(pg_engine, expire_on_commit=False) as db:
        user = _account(db)  # sin fila en `athletes`, como una cuenta recien creada
        db.commit()
    athlete_id = personal_athlete_id_for_user(user)
    routine = {"id": "r1", "name": "Empuje", "exercises": [{"name": "Press", "group": "Pecho"}]}

    res = _client(pg_engine).put(
        "/api/v1/routines/store",
        json={"schema": "coach_ai_routines_v2", "scopes": {athlete_id: [routine]}},
        headers=_headers(user),
    )

    assert res.status_code == 200, res.text


def test_coach_sees_profile_name_and_own_alias_wins(pg_engine):  # noqa: F811
    with Session(pg_engine, expire_on_commit=False) as db:
        coach = _account(db, role=Role.COACH, plan=Plan.COACH)
        named = _account(db, name="Sam Perez")
        aliased = _account(db, name="Nombre De Perfil")
        unnamed = _account(db)
        for athlete, alias in ((named, None), (aliased, "Alias del coach"), (unnamed, None)):
            athlete_id = personal_athlete_id_for_user(athlete)
            db.add(Athlete(athlete_id=athlete_id, display_name=alias))
            db.flush()
            db.add(CoachAthleteAssignment(coach_user_id=coach.id, athlete_id=athlete_id))
        db.commit()
    client = _client(pg_engine)
    headers = _headers(coach, **{COACH_VIEW_HEADER: "1"})

    hub = client.get("/api/v1/athletes/hub", headers=headers).json()["subjects"]
    labels = {s["id"]: s["label"] for s in hub}

    assert labels[personal_athlete_id_for_user(named)] == "Sam Perez"
    assert labels[personal_athlete_id_for_user(aliased)] == "Alias del coach"
    assert labels[personal_athlete_id_for_user(unnamed)].startswith("Atleta ")


def test_coach_activity_feed_excludes_own_reports(pg_engine):  # noqa: F811
    with Session(pg_engine, expire_on_commit=False) as db:
        coach = _account(db, role=Role.COACH, plan=Plan.COACH)
        athlete = _account(db, name="Sam Perez")
        athlete_id = personal_athlete_id_for_user(athlete)
        for subject_id in (personal_athlete_id_for_user(coach), athlete_id):
            db.add(Athlete(athlete_id=subject_id))
            db.flush()
            db.add(
                CoachReport(
                    athlete_id=subject_id,
                    kind=CoachReportKind.SESSION_COMPLETED,
                    ref_id=uuid.uuid4().hex,
                    payload={},
                )
            )
        db.add(CoachAthleteAssignment(coach_user_id=coach.id, athlete_id=athlete_id))
        db.commit()

    res = _client(pg_engine).get(
        "/api/v1/coach/reports", headers=_headers(coach, **{COACH_VIEW_HEADER: "1"})
    )

    assert [(r["athlete_id"], r["athlete_display_name"]) for r in res.json()] == [(athlete_id, "Sam Perez")]
