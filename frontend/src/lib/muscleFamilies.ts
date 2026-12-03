import { BODY_SLUGS, type BodySlug, type BodyValues } from "./bodyMap";
import { round1 } from "./format";

/** Los 5 grupos de la vista de Cargas. El abdomen no entra en ninguno y se informa aparte. */
const FAMILIES: Array<{ key: string; label: string; slugs: BodySlug[] }> = [
  { key: "pecho", label: "Pecho", slugs: ["pecho"] },
  { key: "espalda", label: "Espalda", slugs: ["dorsal", "espalda", "trapecio", "lumbar"] },
  { key: "brazos", label: "Brazos", slugs: ["bicep", "tricep"] },
  { key: "hombro", label: "Hombros", slugs: ["hombro"] },
  { key: "piernas", label: "Piernas", slugs: ["gluteo", "abductor", "aductor", "cuadricep", "femoral", "pantorrilla"] },
];

const GROUPED = new Set<BodySlug>(FAMILIES.flatMap((family) => family.slugs));
export const UNGROUPED_SLUGS: BodySlug[] = BODY_SLUGS.filter((slug) => !GROUPED.has(slug));

export type FamilyValue = {
  key: string;
  label: string;
  slugs: BodySlug[];
  /** Suma de las series de sus musculos (una serie puede contar en varios). */
  total: number;
  /** `total` entre la cantidad de musculos: lo que se compara entre grupos. */
  perMuscle: number;
};

export function groupByFamily(values: BodyValues): FamilyValue[] {
  return FAMILIES.map((family) => {
    const total = family.slugs.reduce((sum, slug) => sum + values[slug], 0);
    return { ...family, total: round1(total), perMuscle: total / family.slugs.length };
  });
}
