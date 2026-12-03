"""Proyecciones a partir de las adaptaciones que ha mostrado *este* atleta.

"Según cómo viene adaptando, si sostiene este plan puede esperar +X kg en press
banca en 8 semanas." Eso se puede sostener: no sale de un modelo poblacional
—que fue medido y no supera baselines triviales— sino de extrapolar la propia
tendencia del atleta, con el intervalo que da su propia variabilidad.

Método: pendiente de Theil-Sen (mediana de las pendientes entre todos los pares
de puntos) sobre el 1RM estimado. Es robusta: una sesión floja o un día de
singles pesados no tuercen la recta, cosa que sí le pasa a mínimos cuadrados.
El intervalo sale de los cuantiles de esas mismas pendientes, así que no asume
ninguna distribución.

Toda proyección lleva además una confianza calculada de los datos, un margen
que nunca es cero y un tope a la ganancia. Son criterios de producto escritos
como constantes, no valores medidos en un backtest.

Tres límites que el texto de la proyección debe respetar siempre:

1. Es **condicional** al plan que viene cumpliendo: si cambia la adherencia,
   la proyección deja de valer.
2. Es **asociación, no promesa**: describe la inercia reciente, no una ley.
3. Si hay poco historial, no se proyecta. Mejor callar que inventar una cifra.
"""

from __future__ import annotations

from collections import defaultdict
from datetime import datetime, timedelta
from statistics import median

from coach_ai.compliance import session_compliance
from coach_ai.training_core.schema import Session

from .types import Projection

MIN_SESSIONS = 6
MIN_SPAN_DAYS = 28
LOOKBACK_DAYS = 84  # 12 semanas: suficiente para una tendencia, no tanto como para arrastrar otra etapa
DEFAULT_HORIZON_WEEKS = 8
INTERVAL_LOW_Q = 0.25
INTERVAL_HIGH_Q = 0.75
METHOD = "theil_sen_own_history_v2"

# Tope de ganancia: 1.25 % del 1RM por semana (10 % en 8 semanas). Un ritmo mayor
# puede darse unas semanas, pero extrapolarlo en línea recta promete de más.
MAX_WEEKLY_GAIN_PCT = 0.0125
# Con cargas muy bajas el porcentaje queda por debajo de un disco: se deja al menos uno.
MIN_GAIN_CAP_KG = 2.5
# Margen mínimo a cada lado: por debajo de un disco chico el rango es humo
# (mismo criterio que MIN_HALF_WIDTH_KG en engine.py). El extremo alto puede
# pasar el tope en este margen.
MIN_MARGIN_KG = 2.5
# Lo mismo para el rango global, en fracción: con un solo ejercicio los cuantiles coinciden.
MIN_MARGIN_PCT = 0.025

# La confianza nunca llega a 1: extrapolar semanas que no han pasado no da certeza.
MAX_CONFIDENCE = 0.8
# Nunca 0: la proyección se muestra, así que declara al menos una confianza baja.
MIN_CONFIDENCE = 0.05
# Cerca de una sesión por semana en toda la ventana ya cuenta como historial completo.
FULL_CONFIDENCE_SESSIONS = 12
# Dispersión (desvío mediano respecto a la recta, sobre el 1RM) que reduce la
# confianza a la mitad. Se elige 3 % para que una oscilación mayor pese más que la recta.
HALF_CONFIDENCE_NOISE = 0.03
# Si la tendencia supera el tope, la recta no describe bien lo que viene.
CAPPED_CONFIDENCE_FACTOR = 0.5
# Un resumen global de uno o dos ejercicios dice poco del conjunto.
FULL_CONFIDENCE_EXERCISES = 3


def _epley(load_kg: float, reps: int) -> float:
    return load_kg * (1.0 + reps / 30.0)


def _series(sessions: list[Session], exercise: str, now: datetime) -> list[tuple[float, float]]:
    """(semanas desde el inicio de la ventana, e1RM) del ejercicio."""
    cutoff = now - timedelta(days=LOOKBACK_DAYS)
    points: list[tuple[datetime, float]] = []
    for session in sorted(sessions, key=lambda s: s.start_time):
        if session.start_time < cutoff:
            continue
        best = 0.0
        for ex in session.exercises:
            if ex.name != exercise:
                continue
            for st in ex.sets:
                if st.is_warmup or st.reps <= 0 or (st.load_kg or 0) <= 0:
                    continue
                best = max(best, _epley(float(st.load_kg), st.reps))
        if best > 0:
            points.append((session.start_time, best))

    if not points:
        return []
    origin = points[0][0]
    return [((when - origin).days / 7.0, value) for when, value in points]


def _theil_sen(points: list[tuple[float, float]]) -> tuple[float, float, float] | None:
    """(pendiente mediana, cuantil bajo, cuantil alto) en unidades por semana."""
    slopes: list[float] = []
    for index, (x1, y1) in enumerate(points):
        for x2, y2 in points[index + 1 :]:
            if x2 - x1 <= 0:
                continue
            slopes.append((y2 - y1) / (x2 - x1))
    if len(slopes) < 3:
        return None
    slopes.sort()

    def quantile(q: float) -> float:
        position = min(int(round(q * (len(slopes) - 1))), len(slopes) - 1)
        return slopes[position]

    return (quantile(0.5), quantile(INTERVAL_LOW_Q), quantile(INTERVAL_HIGH_Q))


def _clamp(value: float, low: float, high: float) -> float:
    return min(max(value, low), high)


def _confidence(
    points: list[tuple[float, float]], slope: float, current: float, *, capped: bool
) -> float:
    """Evidencia detrás de la proyección: nº de puntos, periodo cubierto y dispersión."""
    amount = min(len(points) / FULL_CONFIDENCE_SESSIONS, 1.0)
    span = min((points[-1][0] - points[0][0]) * 7 / LOOKBACK_DAYS, 1.0)
    intercept = median(y - slope * x for x, y in points)
    noise = median(abs(y - intercept - slope * x) for x, y in points) / current
    steadiness = 1.0 / (1.0 + noise / HALF_CONFIDENCE_NOISE)
    confidence = MAX_CONFIDENCE * amount * span * steadiness
    if capped:
        confidence *= CAPPED_CONFIDENCE_FACTOR
    return max(confidence, MIN_CONFIDENCE)


def _adherence(sessions: list[Session], now: datetime, exercise: str | None = None) -> float | None:
    """Cumplimiento medio de series en las últimas 4 semanas."""
    cutoff = now - timedelta(days=28)
    ratios: list[float] = []
    for session in sessions:
        if session.start_time < cutoff:
            continue
        for compliance in session_compliance(session).exercises:
            if exercise is not None and compliance.name != exercise:
                continue
            ratio = compliance.set_completion_ratio
            if ratio is not None:
                ratios.append(ratio)
    return (sum(ratios) / len(ratios)) if ratios else None


def build_projections(
    sessions: list[Session],
    exercises: list[str],
    now: datetime,
    *,
    horizon_weeks: int = DEFAULT_HORIZON_WEEKS,
) -> list[Projection]:
    """Una proyección por ejercicio con historia suficiente, más la general."""
    out: list[Projection] = []
    per_exercise_pct: list[tuple[float, float, float]] = []
    per_exercise_confidence: list[float] = []
    currents: list[float] = []
    any_capped = False

    for exercise in sorted(exercises):
        points = _series(sessions, exercise, now)
        if len(points) < MIN_SESSIONS or (points[-1][0] - points[0][0]) * 7 < MIN_SPAN_DAYS:
            continue

        estimate = _theil_sen(points)
        if estimate is None:
            continue
        slope, low_slope, high_slope = estimate

        current = points[-1][1]
        # Una proyeccion no puede dejar la carga por debajo de cero: sin este
        # tope, un ejercicio con peso añadido cercano a 0 (dominadas, fondos)
        # proyectaba cargas negativas.
        floor = -current
        cap = max(current * MAX_WEEKLY_GAIN_PCT * horizon_weeks, MIN_GAIN_CAP_KG)
        capped = slope * horizon_weeks > cap

        change = _clamp(slope * horizon_weeks, floor, cap)
        low = max(min(_clamp(low_slope * horizon_weeks, floor, cap), change - MIN_MARGIN_KG), floor)
        high = max(_clamp(high_slope * horizon_weeks, floor, cap), change + MIN_MARGIN_KG)
        confidence = _confidence(points, slope, current, capped=capped)
        adherence = _adherence(sessions, now, exercise)

        out.append(
            Projection(
                scope=exercise,
                horizon_weeks=horizon_weeks,
                current_kg=current,
                expected_change_kg=change,
                low_change_kg=low,
                high_change_kg=high,
                expected_change_pct=(change / current) if current else 0.0,
                adherence=adherence,
                basis_sessions=len(points),
                confidence=confidence,
                method=METHOD,
                capped=capped,
            )
        )
        per_exercise_pct.append((change / current, low / current, high / current))
        per_exercise_confidence.append(confidence)
        currents.append(current)
        any_capped = any_capped or capped

    if per_exercise_pct:
        count = len(per_exercise_pct)
        # Mediana e intervalo intercuartil entre ejercicios, no la media de los
        # intervalos: promediando, un ejercicio con historia ruidosa abria el
        # rango global a "-20% o +35%", que no informa ninguna decision.
        changes = sorted(value for value, _, _ in per_exercise_pct)

        def quantile(values: list[float], q: float) -> float:
            position = min(int(round(q * (len(values) - 1))), len(values) - 1)
            return values[position]

        # El margen mínimo es el de los propios ejercicios expresado en fracción,
        # para que el global no parezca más preciso que sus partes.
        margin = max(MIN_MARGIN_PCT, median(MIN_MARGIN_KG / kg for kg in currents))
        cap = MAX_WEEKLY_GAIN_PCT * horizon_weeks
        mean_change = min(quantile(changes, 0.5), cap)
        # -1.0 = -100 %: como en cada ejercicio, la carga no puede bajar de cero.
        mean_low = max(min(quantile(changes, 0.25), mean_change - margin), -1.0)
        mean_high = max(min(quantile(changes, 0.75), cap), mean_change + margin)
        coverage = min(count / FULL_CONFIDENCE_EXERCISES, 1.0)
        confidence = max(median(per_exercise_confidence) * coverage, MIN_CONFIDENCE)
        out.insert(
            0,
            Projection(
                scope="global",
                horizon_weeks=horizon_weeks,
                current_kg=None,
                expected_change_kg=None,
                low_change_kg=None,
                high_change_kg=None,
                expected_change_pct=mean_change,
                low_change_pct=mean_low,
                high_change_pct=mean_high,
                adherence=_adherence(sessions, now),
                basis_sessions=count,
                confidence=confidence,
                method=METHOD,
                capped=any_capped,
            ),
        )

    return out


def weekly_sets_by_group(sessions: list[Session], now: datetime) -> dict[str, float]:
    cutoff = now - timedelta(days=28)
    totals: dict[str, float] = defaultdict(float)
    for session in sessions:
        if session.start_time < cutoff:
            continue
        for compliance in session_compliance(session).exercises:
            totals[compliance.group or "sin_grupo"] += compliance.sets_completed / 4.0
    return dict(sorted(totals.items()))
