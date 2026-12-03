import type { SessionRecord } from "../api";
import { dayKey, isoToDayKey, parseDayKey } from "./dates";

/** Dia (local) de la ultima sesion de cada rutina, por nombre guardado en la sesion. */
export function lastDoneByRoutine(sessions: SessionRecord[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const session of sessions) {
    const name = session.meta?.routine_name;
    const day = isoToDayKey(session.start_time);
    if (typeof name !== "string" || !day) continue;
    if (day > (out.get(name) ?? "")) out.set(name, day);
  }
  return out;
}

/** "hoy" / "ayer" / "hace 5 días". */
export function daysAgoLabel(day: string, now: Date = new Date()): string {
  const days = Math.round((parseDayKey(dayKey(now)).getTime() - parseDayKey(day).getTime()) / 86_400_000);
  if (days <= 0) return "hoy";
  return days === 1 ? "ayer" : `hace ${days} días`;
}
