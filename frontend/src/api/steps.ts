import { http } from "./core";

export type StepSource = "manual" | "synced";

/** Un día con dato. `steps`/`source` es lo que se muestra: si hay dato manual, manda el manual. */
export type StepDay = {
  date: string;
  steps: number;
  source: StepSource;
  manual_steps: number | null;
  synced_steps: number | null;
};

/** Solo trae días con dato: un día que no aparece no tiene dato (no es cero). */
export type StepsRangeResponse = {
  athlete_id: string;
  from_date: string;
  to_date: string;
  days: StepDay[];
};

export function getSteps(athleteId: string, from: string, to: string): Promise<StepsRangeResponse> {
  const qs = new URLSearchParams({ from, to });
  return http(`/api/v1/steps/${encodeURIComponent(athleteId)}?${qs.toString()}`);
}

export function saveManualSteps(athleteId: string, date: string, steps: number): Promise<{ days: StepDay[] }> {
  return http("/api/v1/steps", {
    method: "PUT",
    body: JSON.stringify({ athlete_id: athleteId, source: "manual", days: [{ date, steps }] }),
  });
}

export function saveSyncedSteps(athleteId: string, days: { date: string; steps: number }[]): Promise<{ days: StepDay[] }> {
  return http("/api/v1/steps", {
    method: "PUT",
    body: JSON.stringify({ athlete_id: athleteId, source: "synced", days }),
  });
}

export function deleteManualSteps(athleteId: string, date: string): Promise<{ ok: boolean }> {
  const qs = new URLSearchParams({ source: "manual" });
  return http(`/api/v1/steps/${encodeURIComponent(athleteId)}/${encodeURIComponent(date)}?${qs.toString()}`, {
    method: "DELETE",
  });
}
