from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import cast, delete, select, update
from sqlalchemy.dialects.postgresql import JSONB, array
from sqlalchemy.orm import Session

from app.coach.muscle_groups import canonicalize_muscle_group
from app.coach.reports import normalize_exercise_name
from app.db.models import RoutineStore, RoutineTemplateExerciseIndex
from app.db.repo import ensure_athlete_row

GLOBAL_ROUTINES_SCOPE = "__global__"


def remove_athlete_routine_scopes(db: Session, athlete_ids: list[str]) -> None:
    """Quita de todos los almacenes de rutinas el bloque de cada atleta de `athlete_ids`.

    Un coach guarda las rutinas de cada atleta en su propio almacen, bajo la clave del
    atleta. Cuando el atleta deja de existir, ese bloque se va con el. El resto del almacen
    (otros atletas, rutinas globales, las propias) queda igual. Sin commit.
    """
    removed = set(athlete_ids)
    # La columna es JSON; `?|` (tiene alguna de estas claves) solo existe en JSONB.
    has_block = cast(RoutineStore.store, JSONB)["scopes"].has_any(array(athlete_ids))
    rows = db.execute(select(RoutineStore.user_id, RoutineStore.store).where(has_block)).all()
    for user_id, store in rows:
        scopes = {key: value for key, value in store["scopes"].items() if key not in removed}
        db.execute(
            update(RoutineStore)
            .where(RoutineStore.user_id == user_id)
            .values(store={**store, "scopes": scopes}, updated_at_utc=datetime.now(UTC))
        )


def _template_key(routine: dict[str, Any]) -> str:
    shared_id = routine.get("shared_routine_id")
    if shared_id:
        return f"shared:{shared_id}"
    return f"name:{normalize_exercise_name(str(routine.get('name') or ''))}"


def rebuild_routine_template_exercise_index(
    db: Session,
    coach_user_id: uuid.UUID,
    scopes: dict[str, list[dict[str, Any]]],
    accessible_athlete_ids: set[str],
) -> None:
    """Reconstruye por completo el indice (coach, atleta, rutina, ejercicio)
    a partir del blob de RoutineStore recien guardado.

    Delete+insert total para este coach en cada PUT /routines/store: el
    volumen es "rutinas x ejercicios de la cartera de un coach", barato de
    recalcular completo y evita diffear incrementalmente contra el JSON
    anterior. Solo se indexan scopes de atletas actualmente accesibles -
    evita romper por FK si quedo un scope de un atleta ya desvinculado.
    """
    db.execute(
        delete(RoutineTemplateExerciseIndex).where(
            RoutineTemplateExerciseIndex.coach_user_id == coach_user_id
        )
    )

    for athlete_id, routines in scopes.items():
        if athlete_id == GLOBAL_ROUTINES_SCOPE or athlete_id not in accessible_athlete_ids:
            continue
        if not isinstance(routines, list):
            continue
        # Una cuenta nueva aun no tiene fila en `athletes`; el indice la exige por FK.
        ensure_athlete_row(db, athlete_id)
        db.flush()
        for routine in routines:
            if not isinstance(routine, dict):
                continue
            routine_id = str(routine.get("id") or "").strip()
            routine_name = str(routine.get("name") or "").strip()
            if not routine_id or not routine_name:
                continue
            template_key = _template_key(routine)
            for exercise in routine.get("exercises") or []:
                if not isinstance(exercise, dict):
                    continue
                name = str(exercise.get("name") or "").strip()
                if not name:
                    continue
                db.add(
                    RoutineTemplateExerciseIndex(
                        id=uuid.uuid4(),
                        coach_user_id=coach_user_id,
                        athlete_id=athlete_id,
                        routine_id=routine_id,
                        routine_name=routine_name,
                        template_key=template_key,
                        exercise_name_normalized=normalize_exercise_name(name),
                        muscle_group=canonicalize_muscle_group(exercise.get("group")),
                        target_sets_min=exercise.get("target_sets_min"),
                        target_sets_max=exercise.get("target_sets_max"),
                        target_reps_min=exercise.get("target_reps_min"),
                        target_reps_max=exercise.get("target_reps_max"),
                    )
                )
