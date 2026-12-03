import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";

import {
  MUSCLE_GROUPS,
  createRun,
  getAthleteMuscleInsights,
  getRunSummary,
  listRuns,
  markAthleteSeen,
  muscleGroupLabel,
  updateCoachAthlete,
} from "../api";
import type {
  MuscleGroupState,
  MuscleInsightsResponse,
} from "../api";
import { Sparkline } from "../components/Charts";
import { useAthleteAccess } from "../state/athlete";
import { errorMessage } from "../lib/errors";
import { athleteSummary } from "../lib/athleteSummary";
import { useBodyMeasurements } from "../lib/bodyMetrics";
import { formatDateDayMonth, formatDateTime } from "../lib/locale";
import { useAsyncLoad } from "../lib/useAsyncLoad";
import { useAthleteSessions } from "../lib/useAthleteSessions";
import { formatWeight } from "../lib/units";
import { usePreferences } from "../state/preferences";
import { asPct, confidenceText, rangeText, signedKg as asKg } from "../lib/format";

const TREND_LABEL: Record<string, string> = {
  up: "Progresando",
  down: "En baja",
  stable: "Estable",
  volatile: "Irregular",
  insufficient: "Sin datos suficientes",
};

function MuscleStateRow({ state, isWeakest }: { state: MuscleGroupState; isWeakest: boolean }) {
  const values = state.recent_series.map((point) => point.volume_kg);
  return (
    <div className={`muscleStateRow ${isWeakest ? "weakest" : ""}`.trim()}>
      <div className="hstack" style={{ justifyContent: "space-between" }}>
        <strong>{state.group}</strong>
        <span className="chip">{TREND_LABEL[state.trend_direction] || state.trend_direction}</span>
      </div>
      <Sparkline values={values} />
      <div className="small">
        {state.exercises_involved.length > 0
          ? state.exercises_involved.slice(0, 4).join(", ")
          : "Sin ejercicios registrados aún"}
      </div>
      {isWeakest ? <span className="chip notifyChip">Punto a reforzar</span> : null}
    </div>
  );
}

export default function AthleteDetail() {
  const params = useParams();
  const athleteId = decodeURIComponent(params.athleteId || "");
  const nav = useNavigate();
  const { subjects, setAthleteId } = useAthleteAccess();

  const [insights, setInsights] = useState<MuscleInsightsResponse | null>(null);
  const [editingPlan, setEditingPlan] = useState(false);
  const [draftGroups, setDraftGroups] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [analyzing, setAnalyzing] = useState(false);

  useEffect(() => {
    if (!athleteId) return;
    void markAthleteSeen(athleteId).catch(() => {});
  }, [athleteId]);

  // Abrir la ficha solo lee el ultimo analisis: crear uno escribe en la cuenta del atleta.
  const {
    data: analysis,
    loading: loadingAnalysis,
    reload: reloadAnalysis,
  } = useAsyncLoad(
    async () => {
      const [latest] = await listRuns(athleteId, 1);
      return latest ? await getRunSummary(latest.run_id) : null;
    },
    [athleteId],
    { skip: !athleteId },
  );
  // Las señales con carga de referencia viven aqui, en la vista del entrenador:
  // es quien programa. Al atleta se le muestran las lecturas, sin la carga.
  const signals = analysis?.insights?.signals ?? [];
  const projections = analysis?.insights?.projections ?? [];

  const { sessions, loading: loadingSessions } = useAthleteSessions(athleteId);
  const { history: measures } = useBodyMeasurements(athleteId, 20);
  const { prefs } = usePreferences();
  const summary = useMemo(() => athleteSummary(sessions, measures), [sessions, measures]);

  async function analyzeNow() {
    setAnalyzing(true);
    setError("");
    try {
      await createRun(athleteId, "volume_load_kg", true);
      reloadAnalysis();
    } catch (cause: unknown) {
      setError(errorMessage(cause));
    } finally {
      setAnalyzing(false);
    }
  }

  useEffect(() => {
    if (!athleteId) return;
    let cancelled = false;
    getAthleteMuscleInsights(athleteId)
      .then((res) => {
        if (cancelled) return;
        setInsights(res);
        setDraftGroups(res.priority_muscle_groups);
      })
      .catch(() => {
        if (!cancelled) setInsights(null);
      });
    return () => {
      cancelled = true;
    };
  }, [athleteId]);

  function openSection(path: string) {
    setAthleteId(athleteId);
    nav(path);
  }

  function toggleDraftGroup(group: string) {
    setDraftGroups((prev) => (prev.includes(group) ? prev.filter((item) => item !== group) : [...prev, group]));
  }

  async function savePlan() {
    setSaving(true);
    setError("");
    try {
      await updateCoachAthlete(athleteId, { priority_muscle_groups: draftGroups });
      const res = await getAthleteMuscleInsights(athleteId);
      setInsights(res);
      setEditingPlan(false);
    } catch (cause: unknown) {
      setError(errorMessage(cause));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="container stack">
      {/* El id interno (coach_7658dcb...) no le dice nada a nadie: se muestra el
          nombre del atleta tal como aparece en la cartera. */}
      <header className="titleBlock">
        <h1>{subjects.find((subject) => subject.id === athleteId)?.label || "Atleta"}</h1>
      </header>

      {error ? <section className="message error">{error}</section> : null}

      <section className="surface">
        <div className="statsGrid">
          <article className="statCard">
            <div className="smallLabel">Última sesión</div>
            <strong>
              {loadingSessions ? "…" : summary.lastSessionAt ? formatDateDayMonth(summary.lastSessionAt) : "Sin sesiones"}
            </strong>
          </article>
          <article className="statCard">
            <div className="smallLabel">Sesiones en 4 semanas</div>
            <strong>{loadingSessions ? "…" : summary.sessionsLast4w}</strong>
          </article>
          <article className="statCard">
            <div className="smallLabel">Último peso</div>
            <strong>
              {summary.weightKg != null
                ? formatWeight(summary.weightKg, prefs.weightUnit === "lb" ? "lb" : "kg")
                : "Sin datos"}
            </strong>
            {summary.weightAt ? <div className="small">{formatDateDayMonth(summary.weightAt)}</div> : null}
          </article>
        </div>
      </section>

      <div className="gridCards">
        <button type="button" className="surfaceButton" onClick={() => openSection("/training")}>
          <strong>Rutinas</strong>
          <span className="small">Plantillas, progreso y ajustes de rutina.</span>
        </button>
        <button type="button" className="surfaceButton" onClick={() => openSection("/profile/progress")}>
          <strong>Progresos</strong>
          <span className="small">Medidas, cargas y proyecciones.</span>
        </button>
        <button type="button" className="surfaceButton" onClick={() => openSection("/diet")}>
          <strong>Dieta</strong>
          <span className="small">Plan nutricional.</span>
        </button>
      </div>

      <section className="surface">
        <div className="sectionHead homeHead">
          <h3>Análisis</h3>
          <button
            type="button"
            className="btn btnSlim"
            onClick={() => void analyzeNow()}
            disabled={analyzing || summary.totalSessions === 0}
          >
            {analyzing ? "Calculando..." : "Analizar ahora"}
          </button>
        </div>
        <p className="small">
          {loadingAnalysis
            ? "Cargando el último análisis..."
            : analysis
              ? `Último análisis (${formatDateTime(analysis.generated_at_utc)}).`
              : "Todavía no hay análisis de este atleta."}{" "}
          Un análisis nuevo se guarda también en la cuenta del atleta.
        </p>
      </section>

      {projections.length > 0 ? (
        <section className="surface">
          <div className="sectionHead">
            <h3>Qué cabe esperar</h3>
            <p>
              Proyección de las adaptaciones que ha mostrado este atleta, condicionada a que
              sostenga el cumplimiento actual. La confianza dice cuánta evidencia hay en sus datos.
            </p>
          </div>
          {(() => {
            const global = projections.find((p) => p.scope === "global");
            if (!global) return null;
            const range =
              global.low_change_pct != null && global.high_change_pct != null
                ? ` (${rangeText(asPct(global.low_change_pct), asPct(global.high_change_pct))})`
                : "";
            const adherence =
              global.adherence != null
                ? `, manteniendo el ${Math.round(global.adherence * 100)}% de cumplimiento que lleva`
                : "";
            return (
              <p className="small">
                {`Un escenario posible: si sigue este plan, su cambio general podría rondar ` +
                  `${asPct(global.expected_change_pct)} en ${global.horizon_weeks} ` +
                  `semanas${range}${adherence}, con ${confidenceText(global.confidence)}.`}
              </p>
            );
          })()}
          <div className="rowList">
            {projections
              .filter((projection) => projection.scope !== "global")
              .map((projection) => (
                <div key={projection.scope} className="rowItem signalRow">
                  <div className="rowMain">
                    <strong>{projection.scope}</strong>
                    <span className="small">
                      {`${asKg(projection.expected_change_kg)} en ${projection.horizon_weeks} semanas` +
                        (projection.low_change_kg != null && projection.high_change_kg != null
                          ? ` · ${rangeText(
                              asKg(projection.low_change_kg),
                              asKg(projection.high_change_kg),
                            )}`
                          : "") +
                        ` · ${confidenceText(projection.confidence)}` +
                        (projection.capped ? " · ganancia recortada a un tope prudente" : "")}
                    </span>
                  </div>
                  {projection.current_kg != null ? (
                    <span className="chip noWrapChip">{`1RM est. ${Math.round(projection.current_kg * 10) / 10} kg`}</span>
                  ) : null}
                </div>
              ))}
          </div>
        </section>
      ) : null}

      {signals.length > 0 ? (
        <section className="surface">
          <div className="sectionHead">
            <h3>Señales de entrenamiento</h3>
            <p>
              Lecturas de los datos del atleta (cumplimiento, esfuerzo y bienestar), con la carga
              de referencia. La decisión es tuya: la app no prescribe.
            </p>
          </div>
          <div className="rowList">
            {signals.map((signal) => (
              <div key={`${signal.kind}_${signal.exercise}`} className="rowItem signalRow">
                <div className="rowMain">
                  <strong>{`${signal.exercise} · ${signal.reading}`}</strong>
                  <span className="small">{`${signal.evidence} · ${confidenceText(signal.confidence)}`}</span>
                  <span className="eventRule">{signal.rule}</span>
                </div>
                {signal.reference_load_kg != null ? (
                  <span className="chip">{`${Math.round(signal.reference_load_kg * 10) / 10} kg`}</span>
                ) : null}
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <section className="surface">
        <div className="sectionHead homeHead">
          <h3>Plan: músculos prioritarios</h3>
          <button type="button" className="btn btnSlim" onClick={() => setEditingPlan((prev) => !prev)}>
            {editingPlan ? "Cancelar" : "Editar"}
          </button>
        </div>

        {editingPlan ? (
          <div className="stack" style={{ marginTop: 12 }}>
            <div className="chipRow">
              {MUSCLE_GROUPS.map((group) => (
                <button
                  key={group}
                  type="button"
                  className={`chip chipToggle ${draftGroups.includes(group) ? "active" : ""}`.trim()}
                  onClick={() => toggleDraftGroup(group)}
                >
                  {muscleGroupLabel(group)}
                </button>
              ))}
            </div>
            <button type="button" className="btn primary" onClick={() => void savePlan()} disabled={saving}>
              {saving ? "Guardando..." : "Guardar plan"}
            </button>
          </div>
        ) : (
          <div className="chipRow" style={{ marginTop: 12 }}>
            {(insights?.priority_muscle_groups || []).length === 0 ? (
              <span className="small">Sin músculos prioritarios configurados.</span>
            ) : (
              insights?.priority_muscle_groups.map((group) => (
                <span key={group} className="chip">
                  {group}
                </span>
              ))
            )}
          </div>
        )}
      </section>

      <section className="surface">
        <div className="sectionHead homeHead">
          <h3>Progreso por músculo prioritario</h3>
        </div>
        <div className="stack" style={{ marginTop: 12 }}>
          {!insights || insights.states.length === 0 ? (
            <div className="emptyState">Configura músculos prioritarios para ver el progreso aquí.</div>
          ) : (
            insights.states.map((state) => (
              <MuscleStateRow key={state.group} state={state} isWeakest={state.group === insights.weakest_group} />
            ))
          )}
        </div>
      </section>
    </div>
  );
}
