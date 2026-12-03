import type { BodyMeasurementItem, DietSummaryDayItem, SessionRecord, StepDay } from "../api";

type Cell = string | number | null | undefined;

function escapeCell(value: Cell): string {
  if (value === null || value === undefined) return "";
  let text = String(value);
  // Excel y similares ejecutan como formula un texto que empiece asi (inyeccion CSV).
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(header: string[], rows: Cell[][]): string {
  return [header, ...rows].map((row) => row.map(escapeCell).join(",")).join("\r\n");
}

export function sessionsCsv(sessions: SessionRecord[]): string {
  return toCsv(
    ["inicio", "duracion_min", "rpe_sesion", "ejercicio", "serie", "repeticiones", "carga_kg"],
    sessions.flatMap((session) =>
      (session.exercises || []).flatMap((exercise) =>
        (exercise.sets || []).map((set, index) => [
          session.start_time,
          session.duration_min,
          session.rpe,
          exercise.name,
          index + 1,
          set.reps,
          set.load_kg,
        ]),
      ),
    ),
  );
}

const MEASURE_COLUMNS = [
  "measured_at",
  "weight_kg",
  "height_cm",
  "neck_cm",
  "shoulders_cm",
  "chest_cm",
  "waist_cm",
  "hip_cm",
  "arm_relaxed_cm",
  "arm_flexed_cm",
  "forearm_cm",
  "thigh_cm",
  "calf_cm",
  "body_fat_pct",
  "notes",
] as const;

export function measurementsCsv(items: BodyMeasurementItem[]): string {
  return toCsv(
    [...MEASURE_COLUMNS],
    items.map((item) => MEASURE_COLUMNS.map((column) => item[column])),
  );
}

export function dietDaysCsv(days: DietSummaryDayItem[]): string {
  return toCsv(
    ["fecha", "energia_kcal", "proteina_g", "carbos_g", "grasas_g", "fibra_g"],
    days
      .filter((day) => day.totals.energy_kcal > 0)
      .map((day) => [
        day.date,
        day.totals.energy_kcal,
        day.totals.protein_g,
        day.totals.carbs_g,
        day.totals.fat_g,
        day.totals.fiber_g,
      ]),
  );
}

/** Los dos orígenes por día: el manual y el del teléfono se guardan por separado. */
export function stepsCsv(days: StepDay[]): string {
  return toCsv(
    ["fecha", "pasos_manual", "pasos_telefono"],
    days.map((day) => [day.date, day.manual_steps, day.synced_steps]),
  );
}

export function downloadCsv(filename: string, csv: string): void {
  // El BOM hace que Excel lea las tildes.
  const url = URL.createObjectURL(new Blob(["﻿", csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
