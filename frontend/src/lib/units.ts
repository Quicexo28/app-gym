import type { WeightUnit } from "../state/preferences";

const KG_PER_LB = 0.45359237;

export function toKg(weight: number, unit: WeightUnit): number {
  if (!Number.isFinite(weight)) return 0;
  return unit === "lb" ? weight * KG_PER_LB : weight;
}

export function fromKg(weightKg: number, unit: WeightUnit): number {
  if (!Number.isFinite(weightKg)) return 0;
  return unit === "lb" ? weightKg / KG_PER_LB : weightKg;
}

/** Peso escrito en la unidad del usuario (admite coma decimal) a kg. `undefined` si no hay numero. */
export function parseWeightKg(raw: string, unit: WeightUnit): number | undefined {
  const text = raw.trim().replace(",", ".");
  const value = Number(text);
  return text && Number.isFinite(value) ? toKg(value, unit) : undefined;
}

export function formatWeight(weightKg: number, unit: WeightUnit): string {
  const converted = fromKg(weightKg, unit);
  const rounded = converted >= 100 ? Math.round(converted) : Number(converted.toFixed(1));
  return `${rounded} ${unit}`;
}
