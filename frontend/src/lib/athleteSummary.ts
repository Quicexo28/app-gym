import type { BodyMeasurementItem, SessionRecord } from "../api";

const FOUR_WEEKS_MS = 28 * 86_400_000;

/** Datos de cabecera de la ficha de un atleta. `measures` llega de la mas reciente a la mas antigua. */
export function athleteSummary(sessions: SessionRecord[], measures: BodyMeasurementItem[], now: Date = new Date()) {
  const times = sessions.map((session) => new Date(session.start_time).getTime()).filter(Number.isFinite);
  const weighed = measures.find((item) => typeof item.weight_kg === "number");
  return {
    totalSessions: sessions.length,
    lastSessionAt: times.length > 0 ? new Date(Math.max(...times)).toISOString() : null,
    sessionsLast4w: times.filter((time) => now.getTime() - time <= FOUR_WEEKS_MS).length,
    weightKg: weighed?.weight_kg ?? null,
    weightAt: weighed?.measured_at ?? null,
  };
}
