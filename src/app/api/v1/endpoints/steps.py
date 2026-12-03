"""Pasos por dia: lectura por rango, guardado por lote (idempotente) y borrado.

Regla de choque entre origenes: cada dia guarda como mucho un dato `manual` y uno
`synced` (del telefono), en filas separadas. Guardar un origen nunca toca el otro, asi
que ningun dato se pierde en silencio. Para mostrar, manda el manual (el humano es la
autoridad); el sincronizado sigue guardado y se devuelve aparte en `synced_steps`.
Borrar el manual vuelve a mostrar el sincronizado.

Permisos: un coach solo escribe o borra el dato `manual` de sus atletas. El `synced` sale
del telefono de la persona, asi que solo se acepta sobre el atleta propio de quien escribe.
Cada fila guarda quien escribio su valor actual (`logged_by_user_id`).
"""

from __future__ import annotations

import uuid
from collections import Counter
from collections.abc import Iterable
from datetime import UTC, datetime, timedelta
from datetime import date as date_cls
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.auth.athlete_access import personal_athlete_id_for_user, require_athlete_access
from app.auth.deps import get_current_user
from app.db.engine import get_db
from app.db.models import StepCount
from app.db.models_auth import User
from app.db.repo import ensure_athlete_row

router = APIRouter(prefix="/steps", tags=["steps"])
DbSession = Session

StepSource = Literal["manual", "synced"]

# 200 000 pasos son mas de 2 pasos por segundo durante 24 horas seguidas.
MAX_STEPS_PER_DAY = 200_000
MAX_BATCH_DAYS = 366
MAX_RANGE_DAYS = 366
EARLIEST_DAY = date_cls(2000, 1, 1)
# UTC+14 es la zona mas adelantada: el "manana" de UTC ya es hoy en algun sitio.
_MAX_UTC_OFFSET = timedelta(hours=14)


def latest_allowed_day(now: datetime) -> date_cls:
    """El dia mas adelantado que ya existe en algun lugar del mundo en `now`.

    El servidor no conoce la zona del usuario: rechazar todo dia posterior a hoy en UTC
    romperia a quien vive al este de UTC al final de su dia.
    """
    return (now.astimezone(UTC) + _MAX_UTC_OFFSET).date()


def resolve_day(values: dict[str, int]) -> tuple[int, StepSource]:
    """Valor que se muestra de un dia con al menos un origen: si hay manual, manda el manual."""
    if "manual" in values:
        return values["manual"], "manual"
    return values["synced"], "synced"


class StepDayInput(BaseModel):
    date: date_cls
    steps: int = Field(ge=0, le=MAX_STEPS_PER_DAY)

    @field_validator("date")
    @classmethod
    def _validate_date(cls, value: date_cls) -> date_cls:
        if value < EARLIEST_DAY:
            raise ValueError(f"date must be on or after {EARLIEST_DAY.isoformat()}.")
        if value > latest_allowed_day(datetime.now(UTC)):
            raise ValueError("date cannot be in the future.")
        return value


class StepsUpsertRequest(BaseModel):
    athlete_id: str = Field(min_length=1, max_length=255)
    source: StepSource
    days: list[StepDayInput] = Field(min_length=1, max_length=MAX_BATCH_DAYS)

    @model_validator(mode="after")
    def _validate_unique_dates(self) -> StepsUpsertRequest:
        # Dos valores para el mismo dia en un lote: quedarse con uno perderia el otro.
        repeated = sorted(
            day for day, count in Counter(item.date for item in self.days).items() if count > 1
        )
        if repeated:
            raise ValueError(
                "Each date can appear only once per batch; repeated: "
                + ", ".join(day.isoformat() for day in repeated)
            )
        return self


class StepDayItem(BaseModel):
    date: str
    #: Valor que se muestra y su origen, segun `resolve_day`.
    steps: int
    source: StepSource
    manual_steps: int | None
    synced_steps: int | None


class StepsRangeResponse(BaseModel):
    athlete_id: str
    from_date: str
    to_date: str
    #: Solo dias con dato: un dia sin dato no aparece (no es cero).
    days: list[StepDayItem]


class StepsUpsertResponse(BaseModel):
    athlete_id: str
    #: Estado final de los dias del lote, con los dos origenes.
    days: list[StepDayItem]


def _require_writable_source(user: User, athlete_id: str, source: StepSource) -> None:
    """El dato del telefono solo lo escribe o borra la propia persona, nunca su coach."""
    if source == "synced" and athlete_id != personal_athlete_id_for_user(user):
        raise HTTPException(
            status_code=403, detail="Phone steps can only be written to your own profile."
        )


def _day_items(rows: Iterable[StepCount]) -> list[StepDayItem]:
    by_day: dict[date_cls, dict[str, int]] = {}
    for row in rows:
        by_day.setdefault(row.day, {})[row.source] = row.steps
    items: list[StepDayItem] = []
    for day in sorted(by_day):
        values = by_day[day]
        steps, source = resolve_day(values)
        items.append(
            StepDayItem(
                date=day.isoformat(),
                steps=steps,
                source=source,
                manual_steps=values.get("manual"),
                synced_steps=values.get("synced"),
            )
        )
    return items


@router.get("/{athlete_id}", response_model=StepsRangeResponse)
def get_steps(
    athlete_id: str,
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[DbSession, Depends(get_db)],
    from_: Annotated[date_cls, Query(alias="from")],
    to: Annotated[date_cls, Query(alias="to")],
) -> StepsRangeResponse:
    normalized = require_athlete_access(db, user, athlete_id)
    if to < from_:
        raise HTTPException(status_code=400, detail="'to' must not be before 'from'.")
    if (to - from_).days + 1 > MAX_RANGE_DAYS:
        raise HTTPException(status_code=400, detail=f"Range too large (max {MAX_RANGE_DAYS} days).")

    rows = db.execute(
        select(StepCount).where(
            StepCount.athlete_id == normalized,
            StepCount.day >= from_,
            StepCount.day <= to,
        )
    ).scalars()
    return StepsRangeResponse(
        athlete_id=normalized,
        from_date=from_.isoformat(),
        to_date=to.isoformat(),
        days=_day_items(rows),
    )


@router.put("", response_model=StepsUpsertResponse)
def upsert_steps(
    payload: StepsUpsertRequest,
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[DbSession, Depends(get_db)],
) -> StepsUpsertResponse:
    """Guarda un lote de un solo origen. Repetir el mismo lote deja el mismo estado."""
    athlete_id = require_athlete_access(db, user, payload.athlete_id)
    _require_writable_source(user, athlete_id, payload.source)
    ensure_athlete_row(db, athlete_id)
    # El INSERT de abajo no pasa por el ORM: la fila del atleta debe existir antes (FK).
    db.flush()

    now = datetime.now(UTC)
    stmt = insert(StepCount).values(
        [
            {
                "id": uuid.uuid4(),
                "athlete_id": athlete_id,
                "day": item.date,
                "source": payload.source,
                "steps": item.steps,
                "logged_by_user_id": user.id,
                "created_at_utc": now,
                "updated_at_utc": now,
            }
            for item in payload.days
        ]
    )
    db.execute(
        stmt.on_conflict_do_update(
            constraint="uq_step_counts_athlete_day_source",
            set_={
                "steps": stmt.excluded.steps,
                "logged_by_user_id": stmt.excluded.logged_by_user_id,
                "updated_at_utc": now,
            },
            # Mismo valor: no se toca la fila, ni su fecha de cambio ni quien la escribio.
            where=StepCount.steps != stmt.excluded.steps,
        )
    )
    db.commit()

    rows = db.execute(
        select(StepCount).where(
            StepCount.athlete_id == athlete_id,
            StepCount.day.in_([item.date for item in payload.days]),
        )
    ).scalars()
    return StepsUpsertResponse(athlete_id=athlete_id, days=_day_items(rows))


@router.delete("/{athlete_id}/{day}")
def delete_steps(
    athlete_id: str,
    day: date_cls,
    source: Annotated[StepSource, Query()],
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[DbSession, Depends(get_db)],
) -> dict:
    """Borra solo el dato del origen indicado; el del otro origen se queda."""
    normalized = require_athlete_access(db, user, athlete_id)
    _require_writable_source(user, normalized, source)
    deleted = db.execute(
        delete(StepCount)
        .where(
            StepCount.athlete_id == normalized,
            StepCount.day == day,
            StepCount.source == source,
        )
        .returning(StepCount.id)
    ).first()
    if deleted is None:
        raise HTTPException(status_code=404, detail="Step count not found.")
    db.commit()
    return {"ok": True}
