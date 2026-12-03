from __future__ import annotations

from datetime import UTC, datetime, timedelta

from coach_ai.insights import build_insights
from coach_ai.insights.projections import (
    CAPPED_CONFIDENCE_FACTOR,
    FULL_CONFIDENCE_EXERCISES,
    MAX_CONFIDENCE,
    MAX_WEEKLY_GAIN_PCT,
    MIN_CONFIDENCE,
    MIN_MARGIN_KG,
    MIN_MARGIN_PCT,
)
from coach_ai.training_core.schema import Session, StrengthExercise, StrengthSet

NOW = datetime(2026, 6, 1, 12, 0, tzinfo=UTC)
NAME = "Press banca"


def session(days_ago: int, load: float, *, name: str = NAME, completed: int = 3) -> Session:
    return Session(
        athlete_id="user_1",
        start_time=NOW - timedelta(days=days_ago),
        duration_min=60,
        exercises=[
            StrengthExercise(
                name=name,
                sets=[
                    StrengthSet(
                        reps=5,
                        load_kg=load,
                        meta={"completed": index < completed, "effort_scale": "rpe", "effort_value": 8},
                    )
                    for index in range(3)
                ],
                meta={"target_reps_min": 4, "target_reps_max": 6, "group": "Pecho"},
            )
        ],
    )


def projections(sessions: list[Session]):
    return build_insights(sessions, athlete_id="user_1", now=NOW).projections


def test_proyecta_la_tendencia_propia_del_atleta():
    """+2.5 kg cada 2 semanas durante 10 semanas -> ~+10 kg en 8 semanas."""
    sessions = [session(70 - week * 7, 100.0 + week * 1.25) for week in range(11)]
    by_exercise = next(p for p in projections(sessions) if p.scope == NAME)

    assert by_exercise.horizon_weeks == 8
    assert 8.0 <= by_exercise.expected_change_kg <= 12.0
    assert by_exercise.low_change_kg <= by_exercise.expected_change_kg <= by_exercise.high_change_kg
    assert by_exercise.current_kg is not None


def test_proyeccion_global_resume_los_ejercicios():
    sessions = [session(70 - week * 7, 100.0 + week * 1.25) for week in range(11)]
    global_projection = next(p for p in projections(sessions) if p.scope == "global")

    assert global_projection.expected_change_pct > 0
    assert global_projection.current_kg is None  # el global va en porcentaje


def test_no_proyecta_con_historial_corto():
    sessions = [session(days, 100.0) for days in (20, 15, 10, 5)]
    assert projections(sessions) == []


def test_estancado_proyecta_cerca_de_cero():
    sessions = [session(70 - week * 7, 100.0) for week in range(11)]
    by_exercise = next(p for p in projections(sessions) if p.scope == NAME)

    assert abs(by_exercise.expected_change_kg) < 1.0


def test_la_proyeccion_lleva_la_adherencia_observada():
    """La proyeccion es condicional al plan que viene cumpliendo."""
    sessions = [
        session(70 - week * 7, 100.0 + week, completed=2 if week % 2 else 3) for week in range(11)
    ]
    by_exercise = next(p for p in projections(sessions) if p.scope == NAME)

    assert by_exercise.adherence is not None
    assert 0.0 < by_exercise.adherence <= 1.0


def weekly(loads: list[float], *, name: str = NAME) -> list[Session]:
    """Una sesion por semana; la ultima, hace 0 dias."""
    last = len(loads) - 1
    return [session((last - i) * 7, load, name=name) for i, load in enumerate(loads)]


def one(sessions: list[Session], scope: str = NAME):
    return next(p for p in projections(sessions) if p.scope == scope)


def steep() -> list[Session]:
    """Fallo A4: subida identica cada vez, 1RM ~50 kg y casi +4 kg por semana."""
    return weekly([10.0 + 3.3 * week for week in range(11)])


def test_el_margen_nunca_es_cero_con_historial_perfectamente_regular():
    for sessions in (weekly([100.0] * 11), weekly([100.0 + week for week in range(11)]), steep()):
        p = one(sessions)
        assert p.expected_change_kg - p.low_change_kg >= MIN_MARGIN_KG - 1e-9
        assert p.high_change_kg - p.expected_change_kg >= MIN_MARGIN_KG - 1e-9


def test_la_ganancia_proyectada_tiene_tope():
    p = one(steep())
    cap = p.current_kg * MAX_WEEKLY_GAIN_PCT * p.horizon_weeks

    assert p.capped
    assert abs(p.expected_change_kg - cap) < 1e-9
    assert abs(p.high_change_kg - (cap + MIN_MARGIN_KG)) < 1e-9
    assert p.low_change_kg < p.expected_change_kg


def test_una_tendencia_moderada_no_se_recorta():
    assert not one(weekly([100.0 + week for week in range(11)])).capped


def test_superar_el_tope_baja_la_confianza():
    moderate = one(weekly([100.0 + week for week in range(11)]))
    capped = one(steep())

    assert abs(capped.confidence - moderate.confidence * CAPPED_CONFIDENCE_FACTOR) < 1e-9


def test_toda_proyeccion_lleva_confianza_acotada():
    for sessions in (steep(), weekly([100.0] * 11), weekly([100.0, 60.0] * 6)):
        for p in projections(sessions):
            assert MIN_CONFIDENCE <= p.confidence <= MAX_CONFIDENCE


def test_menos_puntos_dan_menos_confianza():
    full = [session(day, 100.0) for day in range(0, 71, 7)]
    sparse = [session(day, 100.0) for day in range(0, 71, 14)]

    assert one(sparse).confidence < one(full).confidence


def test_menos_periodo_da_menos_confianza():
    long = [session(day, 100.0) for day in range(0, 71, 7)]
    short = [session(day, 100.0) for day in range(0, 31, 3)]

    assert one(short).confidence < one(long).confidence


def test_mas_dispersion_da_menos_confianza():
    clean = weekly([100.0] * 11)
    noisy = weekly([100.0, 90.0, 110.0, 92.0, 108.0, 100.0, 91.0, 109.0, 93.0, 107.0, 100.0])

    assert one(noisy).confidence < one(clean).confidence


def test_el_global_con_un_ejercicio_tiene_margen_y_menos_confianza():
    sessions = weekly([100.0] * 11)
    total, single = one(sessions, "global"), one(sessions)

    assert total.expected_change_pct - total.low_change_pct >= MIN_MARGIN_PCT - 1e-9
    assert total.high_change_pct - total.expected_change_pct >= MIN_MARGIN_PCT - 1e-9
    assert abs(total.confidence - single.confidence / FULL_CONFIDENCE_EXERCISES) < 1e-9


def test_el_global_tambien_tiene_tope():
    """Con carga baja el tope por ejercicio es un disco; el global sigue en porcentaje."""
    total = one(weekly([2.0 + week for week in range(11)]), "global")
    cap = MAX_WEEKLY_GAIN_PCT * total.horizon_weeks

    assert total.capped
    assert abs(total.expected_change_pct - cap) < 1e-9
    assert total.low_change_pct < total.expected_change_pct < total.high_change_pct
