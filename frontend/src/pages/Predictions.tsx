import { useState } from "react";
import { useNavigate } from "react-router-dom";

import { createRun, listRuns } from "../api";
import type { RunListItem } from "../api";
import { useAthleteId } from "../state/athlete";
import { APP_LOCALE } from "../lib/locale";
import { errorMessage } from "../lib/errors";
import { useAsyncLoad } from "../lib/useAsyncLoad";

const NO_RUNS: RunListItem[] = [];

// Mismos nombres que los titulos del motor (`coach_ai/suggestions/engine.py`).
const SCENARIO_LABEL: Record<string, string> = {
  recovery: "recuperación",
  maintenance: "mantenimiento",
  progression: "progresión conservadora",
  variation: "introducir variación",
  stabilize: "estabilizar",
  data_review: "revisar los datos",
};

function scenarioTitle(name: string | undefined): string {
  const label = name ? SCENARIO_LABEL[name] : undefined;
  return label ? `Escenario: ${label}` : "Análisis sin escenario";
}

const percent = (value: unknown) => (typeof value === "number" ? `${Math.round(value * 100)}%` : "sin dato");

export default function Predictions() {
  const [athleteId] = useAthleteId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const nav = useNavigate();

  // Un error al listar se ignora: la lista queda vacía.
  const { data: runsData } = useAsyncLoad(() => listRuns(athleteId, 20), [athleteId], { skip: !athleteId });
  const runs = runsData ?? NO_RUNS;

  async function runNow() {
    if (!athleteId) return;

    setBusy(true);
    setError("");
    try {
      const res = await createRun(athleteId, "volume_load_kg", true);
      nav(`/predictions/run/${encodeURIComponent(res.run_id)}`);
    } catch (e: unknown) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="container stack">
      <header className="titleBlock">
        <h1>Predicción</h1>
        <p>Qué dice tu historial: próximas series, marcas y avisos con su regla.</p>
        <p className="small">
          Son estimaciones con incertidumbre, no consejo médico. Ante dolor, lesión o una condición de salud,
          consulta a un profesional.
        </p>
      </header>

      {error ? <section className="message error">{error}</section> : null}

      <section className="surface">
        <div className="quickActions">
          <button className="btn primary" onClick={runNow} disabled={busy || !athleteId}>
            {busy ? "Calculando..." : "Analizar mi historial"}
          </button>
        </div>

        <div className="sectionHead" style={{ marginTop: 20 }}>
          <h3>Análisis recientes</h3>
        </div>

        <p className="small">
          La confianza dice cuánta evidencia hay en tus datos. La probabilidad compara este escenario con los otros.
        </p>

        {runs.length === 0 ? (
          <div className="emptyState">Todavía no has analizado tu historial.</div>
        ) : (
          <div className="stack compactStack" style={{ marginTop: 10 }}>
            {runs.map((r) => (
              <button
                key={r.run_id}
                className="listItem listItemAction"
                onClick={() => nav(`/predictions/run/${encodeURIComponent(r.run_id)}`)}
              >
                <div className="listMain">
                  <strong>{scenarioTitle(r.summary?.top_scenario)}</strong>
                  <span className="small">{new Date(r.generated_at_utc).toLocaleString(APP_LOCALE)}</span>
                </div>
                <div className="listMeta">
                  <span className="chip">{`Confianza ${percent(r.summary?.confidence_top)}`}</span>
                  <span className="small">{`Probabilidad ${percent(r.summary?.top_probability)}`}</span>
                </div>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
