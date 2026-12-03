from __future__ import annotations

import uuid
from collections.abc import Iterable
from datetime import datetime

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db.models import Athlete, TrainingSession
from app.db.models_auth import UserSettings
from coach_ai.training_core import Session as DomainSession
from coach_ai.training_core.metrics import compute_session_metrics
from coach_ai.training_core.validation import validate_session


def ensure_athlete(db: Session, athlete_id: str) -> None:
    if db.get(Athlete, athlete_id) is None:
        db.add(Athlete(athlete_id=athlete_id))
        db.commit()


def ensure_athlete_row(db: Session, athlete_id: str) -> None:
    """Como `ensure_athlete`, pero sin commit: lo hace el endpoint con el resto del cambio."""
    if db.get(Athlete, athlete_id) is not None:
        return
    db.add(Athlete(athlete_id=athlete_id))


def athlete_display_names(db: Session, athlete_ids: Iterable[str]) -> dict[str, str]:
    """Nombre visible por atleta: el que puso el coach o, si no hay, el del perfil del usuario.

    Llamar solo con ids a los que quien consulta ya tiene acceso.
    """
    ids = list(athlete_ids)
    profile_owners: dict[uuid.UUID, str] = {}
    for athlete_id in ids:
        if athlete_id.startswith("user_"):
            try:
                profile_owners[uuid.UUID(hex=athlete_id.removeprefix("user_"))] = athlete_id
            except ValueError:
                continue

    names = {
        profile_owners[user_id]: name
        for user_id, name in db.execute(
            select(UserSettings.user_id, UserSettings.profile_display_name).where(
                UserSettings.user_id.in_(list(profile_owners))
            )
        ).all()
        if name
    }
    names.update(
        (athlete_id, name)
        for athlete_id, name in db.execute(
            select(Athlete.athlete_id, Athlete.display_name).where(Athlete.athlete_id.in_(ids))
        ).all()
        if name
    )
    return names


def upsert_session(db: Session, s: DomainSession) -> dict:
    """Insert session if not exists (uq athlete_id + start_time).
    Returns: {inserted: bool, issues: [...], session_key: ...}
    """
    issues = validate_session(s)
    m = compute_session_metrics(s)

    ensure_athlete(db, s.athlete_id)

    row = TrainingSession(
        athlete_id=s.athlete_id,
        start_time=s.start_time,
        duration_min=float(s.duration_min),
        rpe=None if s.rpe is None else float(s.rpe),
        modality=s.modality,
        source=s.source,
        exercises=[ex.model_dump() for ex in s.exercises],
        meta=s.meta,
        volume_load_kg=m.volume_load_kg,
        srpe_load=m.srpe_load,
        sets_total=m.sets_total,
        reps_total=m.reps_total,
    )
    db.add(row)
    try:
        db.commit()
        return {
            "inserted": True,
            "issues": [i.to_dict() for i in issues],
            "session_key": (s.athlete_id, s.start_time.isoformat()),
        }
    except IntegrityError:
        db.rollback()
        return {
            "inserted": False,
            "issues": [i.to_dict() for i in issues],
            "session_key": (s.athlete_id, s.start_time.isoformat()),
        }


def get_session_by_key(db: Session, athlete_id: str, start_time: datetime) -> TrainingSession | None:
    return db.execute(
        select(TrainingSession).where(
            TrainingSession.athlete_id == athlete_id,
            TrainingSession.start_time == start_time,
        )
    ).scalar_one_or_none()


def find_previous_session_same_routine(
    db: Session, athlete_id: str, routine_id: str | None, before_start_time: datetime
) -> TrainingSession | None:
    """Sesion inmediatamente anterior de la misma rutina, para el reporte de
    comparacion % al coach. Filtra en Python (no via operador JSON en SQL):
    el volumen por atleta es chico y evita atarse a un dialecto especifico.
    """
    if not routine_id:
        return None
    rows = (
        db.execute(
            select(TrainingSession)
            .where(
                TrainingSession.athlete_id == athlete_id,
                TrainingSession.start_time < before_start_time,
            )
            .order_by(TrainingSession.start_time.desc())
        )
        .scalars()
        .all()
    )
    for row in rows:
        if (row.meta or {}).get("routine_id") == routine_id:
            return row
    return None


def list_sessions_for_athlete(db: Session, athlete_id: str) -> list[DomainSession]:
    q = (
        select(TrainingSession)
        .where(TrainingSession.athlete_id == athlete_id)
        .order_by(TrainingSession.start_time.asc())
    )
    rows = db.execute(q).scalars().all()

    out: list[DomainSession] = []
    for r in rows:
        out.append(
            DomainSession(
                athlete_id=r.athlete_id,
                start_time=r.start_time,
                duration_min=r.duration_min,
                rpe=r.rpe,
                modality=r.modality,
                exercises=[] if not r.exercises else r.exercises,  # pydantic soporta dicts
                source=r.source,
                meta=r.meta or {},
            )
        )
    return out
