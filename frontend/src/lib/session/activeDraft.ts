/**
 * Reglas sobre el borrador de sesión activa. Hay uno solo por cuenta (no uno por atleta):
 * empezar otra sesión lo reemplaza, así que antes se pregunta.
 */

type DraftOwner = { athleteId: string; step: string };

/** El borrador en curso si es de otro atleta: empezar una sesión ahora lo pisaría. */
export function otherAthleteDraft<T extends DraftOwner>(draft: T | null, athleteId: string): T | null {
  if (!draft || draft.step !== "capture_session") return null;
  return draft.athleteId === athleteId ? null : draft;
}

/**
 * true si la sesión en curso es de un atleta que no está en la lista actual (se perdió el
 * acceso o se apagó la vista coach). Solo con una lista recién confirmada por el servidor:
 * sin señal, o mientras carga, la lista puede estar vacía o vieja.
 */
export function draftOutsideAthleteList(
  draft: DraftOwner | null,
  athleteIds: string[],
  listConfirmed: boolean,
): boolean {
  if (!draft || draft.step !== "capture_session" || !listConfirmed) return false;
  return athleteIds.length > 0 && !athleteIds.includes(draft.athleteId);
}
