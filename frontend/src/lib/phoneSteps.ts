/**
 * Lectura de los pasos del teléfono (Health Connect en Android, Salud en iOS) con
 * `capacitor-health`. Solo nativo; el plugin se importa de forma perezosa. Se guardan como
 * origen `synced`, que nunca pisa el registro a mano.
 */

import { Capacitor } from "@capacitor/core";

import { saveSyncedSteps } from "../api";
import { dayKey, parseDayKey } from "./dates";
import { loadString, removeKey, saveString } from "./storage";
import { MAX_STEPS_PER_DAY } from "./steps";

/** `startDate` llega como fecha local sin zona (Android) o como milisegundos (iOS). */
export type PhoneStepsSample = { startDate: string | number; value?: number | null };

export type PhoneStepsResult = { status: "ok"; days: number } | { status: "unavailable" } | { status: "denied" };

/** Solo días de `keys` con un total válido: el backend rechaza el lote entero si uno no lo es. */
export function phoneStepDays(samples: PhoneStepsSample[], keys: string[]): { date: string; steps: number }[] {
  const byDate = new Map<string, number>();
  for (const { startDate, value } of samples) {
    const date = typeof startDate === "number" ? dayKey(new Date(startDate)) : startDate.slice(0, 10);
    if (typeof value !== "number" || !keys.includes(date)) continue;
    const steps = Math.round(value);
    if (steps >= 0 && steps <= MAX_STEPS_PER_DAY) byDate.set(date, steps);
  }
  return [...byDate].map(([date, steps]) => ({ date, steps }));
}

// La activación se guarda por atleta: otra cuenta en el mismo teléfono no hereda la lectura.
const storageKey = (athleteId: string) => `coach_ai_phone_steps_v1:${athleteId}`;

export function isPhoneStepsEnabled(athleteId: string): boolean {
  return loadString(storageKey(athleteId)) === "1";
}

export function disablePhoneSteps(athleteId: string): void {
  removeKey(storageKey(athleteId));
}

/** El plugin declara una lista, pero el código nativo devuelve un objeto: se aceptan ambos. */
function grantsSteps(permissions: object): boolean {
  return [permissions].flat().some((entry) => (entry as Record<string, boolean>).READ_STEPS === true);
}

/** Pide el permiso. En iOS "concedido" no es seguro: Salud no revela si se negó la lectura. */
export async function enablePhoneSteps(athleteId: string): Promise<"ok" | "unavailable" | "denied"> {
  const { Health } = await import("capacitor-health");
  // En Android además inicializa el cliente de Health Connect: va antes de cualquier otra llamada.
  if (!(await Health.isHealthAvailable()).available) return "unavailable";
  const { permissions } = await Health.requestHealthPermissions({ permissions: ["READ_STEPS"] });
  if (!grantsSteps(permissions)) return "denied";
  saveString(storageKey(athleteId), "1");
  return "ok";
}

/** Lee los días de `keys` (del más antiguo a hoy) y los sube. No pide permisos. */
export async function syncPhoneSteps(athleteId: string, keys: string[]): Promise<PhoneStepsResult> {
  const { Health } = await import("capacitor-health");
  if (!(await Health.isHealthAvailable()).available) return { status: "unavailable" };
  // Android devuelve una lista vacía sin permiso; iOS no implementa la comprobación.
  if (Capacitor.getPlatform() === "android") {
    const { permissions } = await Health.checkHealthPermissions({ permissions: ["READ_STEPS"] });
    if (!grantsSteps(permissions)) return { status: "denied" };
  }
  const { aggregatedData } = await Health.queryAggregated({
    startDate: parseDayKey(keys[0]).toISOString(),
    endDate: new Date().toISOString(),
    dataType: "steps",
    bucket: "day",
  });
  const days = phoneStepDays(aggregatedData, keys);
  if (days.length > 0) await saveSyncedSteps(athleteId, days);
  return { status: "ok", days: days.length };
}

export async function openHealthConnectSettings(): Promise<void> {
  const { Health } = await import("capacitor-health");
  await Health.openHealthConnectSettings();
}

export async function openHealthConnectInPlayStore(): Promise<void> {
  const { Health } = await import("capacitor-health");
  await Health.showHealthConnectInPlayStore();
}
