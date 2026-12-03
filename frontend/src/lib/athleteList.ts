import type { AccessibleSubject } from "../api";
import { loadJSON, saveJSON } from "./storage";

/**
 * Última lista de atletas que dio el servidor, guardada por cuenta (ver `storage.ts`).
 * Sirve para abrir la app sin señal sin perder el atleta elegido.
 */
export type AthleteList = {
  subjects: AccessibleSubject[];
  canSwitch: boolean;
  serverDefault: string | null;
};

const KEY = "coach_ai_athlete_list_v1";

export function saveAthleteList(list: AthleteList): void {
  saveJSON(KEY, list);
}

export function readAthleteList(): AthleteList | null {
  const stored = loadJSON<Partial<AthleteList> | null>(KEY, null);
  if (!stored || !Array.isArray(stored.subjects)) return null;
  return {
    subjects: stored.subjects.filter(
      (subject): subject is AccessibleSubject => typeof subject?.id === "string" && subject.id !== "",
    ),
    canSwitch: stored.canSwitch === true,
    serverDefault: typeof stored.serverDefault === "string" ? stored.serverDefault : null,
  };
}
