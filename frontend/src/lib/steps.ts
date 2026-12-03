import type { StepDay } from "../api";
import { addDays, dayKey, parseDayKey } from "./dates";
import { APP_LOCALE } from "./locale";

/** Mismo tope que el backend (`MAX_STEPS_PER_DAY` en `endpoints/steps.py`). */
export const MAX_STEPS_PER_DAY = 200_000;

/** Las `length` claves de día que terminan en `endKey` (incluido), de la más antigua a la más reciente. */
export function dayWindow(endKey: string, length: number): string[] {
  const end = parseDayKey(endKey);
  return Array.from({ length }, (_, idx) => dayKey(addDays(end, idx - length + 1)));
}

/**
 * Solo se registra dentro de la ventana cargada: fuera de ella la pantalla no conoce el dato
 * manual anterior, y "Deshacer" lo borraría en vez de restaurarlo.
 */
export function isInWindow(key: string, keys: string[]): boolean {
  return keys.length > 0 && key >= keys[0] && key <= keys[keys.length - 1];
}

/** Pasos que se muestran en cada día de `keys`; `null` si ese día no tiene dato. */
export function windowValues(days: StepDay[], keys: string[]): Array<number | null> {
  const byDate = new Map(days.map((day) => [day.date, day.steps]));
  return keys.map((key) => byDate.get(key) ?? null);
}

export type StepsSummary = {
  /** Promedio de los días con dato (redondeado); `null` si ninguno tiene. */
  average: number | null;
  daysWithData: number;
  totalDays: number;
};

/** Un día sin dato no cuenta como cero: no entra ni en la suma ni en el número de días. */
export function summarizeSteps(values: Array<number | null>): StepsSummary {
  const present = values.filter((value): value is number => value !== null);
  const total = present.reduce((acc, value) => acc + value, 0);
  return {
    average: present.length > 0 ? Math.round(total / present.length) : null,
    daysWithData: present.length,
    totalDays: values.length,
  };
}

/**
 * Lee el número que escribe la persona: entero de 0 a `MAX_STEPS_PER_DAY`. Admite
 * separador de miles ("8.432", "8,432", "8 432"); un decimal ("8,5") no es válido.
 */
export function parseStepsInput(raw: string): number | null {
  const text = raw.trim();
  if (!/^\d+$/.test(text) && !/^\d{1,3}([.,\s]\d{3})+$/.test(text)) return null;
  const value = Number(text.replace(/[.,\s]/g, ""));
  return value <= MAX_STEPS_PER_DAY ? value : null;
}

const STEPS_FORMAT = new Intl.NumberFormat(APP_LOCALE, { maximumFractionDigits: 0 });

/** "8.432" */
export function formatSteps(value: number): string {
  return STEPS_FORMAT.format(value);
}
