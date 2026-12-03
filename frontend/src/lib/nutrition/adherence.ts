/** Margen alrededor del objetivo de energia para contar un dia como "cerca". */
const TOLERANCE = 0.1;

/** Reparte los dias registrados en cerca / por debajo / por encima del objetivo de energia. */
export function targetAdherence(days: Array<{ totals: { energy_kcal: number } }>, target: number) {
  const below = days.filter((day) => day.totals.energy_kcal < target * (1 - TOLERANCE)).length;
  const above = days.filter((day) => day.totals.energy_kcal > target * (1 + TOLERANCE)).length;
  return { near: days.length - below - above, below, above };
}
