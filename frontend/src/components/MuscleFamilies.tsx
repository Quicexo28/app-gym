import { bodyOpacity, BODY_SLUG_LABELS, normalizeBodyValue, type BodySlug, type BodyValues } from "../lib/bodyMap";
import { round1 } from "../lib/format";
import { groupByFamily, UNGROUPED_SLUGS } from "../lib/muscleFamilies";
import RadarChart from "./RadarChart";

const seriesText = (value: number) => (value > 0 ? `${round1(value)} series` : "sin series");

/** Series agrupadas en 5 familias. Las cifras viven en "Ver más detalles". */
export default function MuscleFamilies({
  values,
  selected,
  onSelect,
}: {
  values: BodyValues;
  selected: BodySlug | null;
  onSelect: (slug: BodySlug) => void;
}) {
  const families = groupByFamily(values);
  const max = Math.max(0, ...families.map((family) => family.perMuscle));

  const muscleButton = (slug: BodySlug) => (
    <li key={slug}>
      <button type="button" className="familyMuscle" aria-pressed={selected === slug} onClick={() => onSelect(slug)}>
        <span>{BODY_SLUG_LABELS[slug]}</span>
        <span className="small">{seriesText(values[slug])}</span>
      </button>
    </li>
  );

  return (
    <>
      <ul className="bodyMapList" aria-label="Volumen relativo por grupo">
        {families.map((family) => {
          const ratio = normalizeBodyValue(family.perMuscle, max);
          return (
            <li key={family.key} className="bodyMapRow barRow">
              <span className="barLabel">{family.label}</span>
              <span className="barTrack">
                <span className="barFill" style={{ display: "block", width: `${ratio * 100}%`, opacity: bodyOpacity(ratio) }} />
              </span>
              <span className="barValue">{family.total > 0 ? "" : "sin datos"}</span>
            </li>
          );
        })}
      </ul>

      <h4 className="radarTitle">Equilibrio entre grupos</h4>
      <p className="small">Cada punta compara las series del grupo divididas entre sus músculos.</p>
      <RadarChart
        axes={families.map((family) => ({ key: family.key, label: family.label, value: family.perMuscle }))}
        description={`Gráfico de araña de 5 grupos, en series por músculo. ${families
          .map((family) => `${family.label}: ${round1(family.perMuscle)}`)
          .join(", ")}`}
      />

      <details className="familyDetails">
        <summary>Ver más detalles</summary>
        {families.map((family) => (
          <section key={family.key}>
            <h4>{family.label}</h4>
            <p className="small">
              {family.total > 0
                ? `${seriesText(family.total)} en total · ${round1(family.perMuscle)} por músculo`
                : "Sin series en el periodo."}
            </p>
            <ul>{family.slugs.map(muscleButton)}</ul>
          </section>
        ))}
        <section>
          <h4>Fuera de estos grupos</h4>
          <ul>{UNGROUPED_SLUGS.map(muscleButton)}</ul>
        </section>
        <p className="small">Un ejercicio puede sumar a varios músculos. Toca un músculo para ver sus marcas.</p>
      </details>
    </>
  );
}
