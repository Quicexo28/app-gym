import { useMemo } from "react";
import { useNavigate } from "react-router-dom";

import {
  buildDefinitionByKey,
  FIELD_GROUPS,
  formatMetricValue,
  formatDeltaArrow,
  formatPercentDelta,
  rawMetricValue,
  useBodyMeasurements,
} from "../lib/bodyMetrics";
import { useAthleteAccess, useAthleteId } from "../state/athlete";
import { usePreferences } from "../state/preferences";
import { APP_LOCALE } from "../lib/locale";

export default function BodyMetrics() {
  const navigate = useNavigate();
  const [athleteId] = useAthleteId();
  const { activeSubject } = useAthleteAccess();
  const { prefs } = usePreferences();
  const { definitions, history, loading, error } = useBodyMeasurements(athleteId);

  const definitionByKey = useMemo(() => buildDefinitionByKey(definitions), [definitions]);
  const latest = history[0] || null;

  const cards = useMemo(() => {
    return FIELD_GROUPS.map((group) => ({
      ...group,
      items: group.keys.map((key) => {
        const info = definitionByKey.get(key);
        // Un registro puede traer solo algunas medidas: último y anterior se buscan por medida.
        const [current, previous] = history.filter((entry) => rawMetricValue(entry, key) !== null);
        const valueLabel = current ? formatMetricValue(current, key, prefs.weightUnit) : null;
        const deltaLabel = formatPercentDelta(
          current ? rawMetricValue(current, key) : null,
          previous ? rawMetricValue(previous, key) : null,
        );
        return { key, label: info?.label || key, valueLabel, deltaLabel };
      }),
    }));
  }, [definitionByKey, history, prefs.weightUnit]);

  const viewing = activeSubject && activeSubject.kind !== "self" ? `Viendo: ${activeSubject.label}` : "";

  return (
    <>
      {error ? <section className="message error">{error}</section> : null}

      <section className="surface">
        <div className="sectionHead">
          <h3>Progreso en medidas</h3>
          {viewing || latest ? (
            <p>
              {[viewing, latest ? `Último control: ${new Date(latest.measured_at).toLocaleDateString(APP_LOCALE)}` : ""]
                .filter(Boolean)
                .join(" | ")}
            </p>
          ) : null}
        </div>
        {loading || !latest ? (
          <div className="emptyState" style={{ marginTop: 12 }}>
            {loading ? "Cargando histórico..." : "Aún no hay mediciones registradas para este sujeto."}
          </div>
        ) : null}
      </section>

      <div className="quickActions">
        <button className="btn primary" onClick={() => navigate("/profile/progress/medida/nueva")} disabled={!athleteId}>
          Registrar medidas
        </button>
      </div>

      {loading || !latest ? null : (
        cards.map((group) => (
          <section key={group.title} className="surface">
            <div className="sectionHead">
              <h3>{group.title}</h3>
            </div>
            <div className="gridCards" style={{ marginTop: 12 }}>
              {group.items.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  className="metricCard"
                  onClick={() =>
                    navigate(item.valueLabel ? `/profile/progress/medida/${item.key}` : `/profile/progress/medida/nueva?key=${item.key}`)
                  }
                >
                  <span className="smallLabel">{item.label}</span>
                  <strong className="metricCardValue">{item.valueLabel || "Sin datos"}</strong>
                  {item.valueLabel ? (
                    <span className="metricCardDelta">{formatDeltaArrow(item.deltaLabel) || "Sin comparación"}</span>
                  ) : (
                    <span className="metricCardAction">+ Registrar</span>
                  )}
                </button>
              ))}
            </div>
          </section>
        ))
      )}
    </>
  );
}
