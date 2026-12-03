import type { BodySlug, BodyValues } from "./bodyMap";
import { round1 } from "./format";

/** Los grupos de la vista de Cargas: cada musculo del mapa esta en uno solo. */
const FAMILIES: Array<{ key: string; label: string; slugs: BodySlug[] }> = [
  { key: "pecho", label: "Pecho", slugs: ["pecho"] },
  { key: "espalda", label: "Espalda", slugs: ["dorsal", "espalda", "trapecio", "lumbar"] },
  { key: "brazos", label: "Brazos", slugs: ["bicep", "tricep"] },
  { key: "hombro", label: "Hombros", slugs: ["hombro"] },
  { key: "abdomen", label: "Abdomen", slugs: ["abdomen"] },
  { key: "piernas", label: "Piernas", slugs: ["gluteo", "abductor", "aductor", "cuadricep", "femoral", "pantorrilla"] },
];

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
