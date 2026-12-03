import { ApiError, createDietEntry, type MealEntryCreatePayload } from "../../api";
import { isNetworkError } from "../sessionOutbox";
import { loadJSON, saveJSON, uid } from "../storage";

/**
 * Cola local de comidas pendientes de subir (soporte offline), mismo patron
 * que `lib/sessionOutbox.ts`.
 *
 * A diferencia de las sesiones, el backend de `POST /diet/entries` NO
 * deduplicaba por naturaleza: reintentar el mismo payload creaba una comida
 * repetida en el diario del usuario. Para que reintentar sea seguro, cada
 * comida lleva un `client_ref` generado UNA VEZ, ANTES DEL PRIMER ENVÍO (ver
 * `createMealRefKeeper`) — así el envío directo y los reintentos de la cola
 * viajan con el mismo ref, y el backend devuelve la entrada ya creada en vez
 * de duplicarla (doc `modulo-dieta.md` #7 criterio 6).
 */

export type MealOutboxEntry = {
  id: string;
  payload: MealEntryCreatePayload;
  created_at_ms: number;
  attempts: number;
  last_error?: string;
  /** El servidor negó el permiso (403): se aparta, se avisa y solo la borra el usuario. */
  blocked?: boolean;
};

const KEY = "coach_ai_meal_outbox_v1";
const MAX_ATTEMPTS = 20;

export const MEAL_OUTBOX_CHANGED_EVENT = "coach-ai:meal-outbox-changed";

let flushing = false;

function readOutbox(): MealOutboxEntry[] {
  const raw = loadJSON<unknown>(KEY, []);
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (entry): entry is MealOutboxEntry =>
      !!entry && typeof entry === "object" && "id" in entry && "payload" in entry,
  );
}

function hasStatus(error: unknown, status: number): boolean {
  return error instanceof ApiError && error.status === status;
}

function writeOutbox(entries: MealOutboxEntry[]): void {
  saveJSON(KEY, entries);
  window.dispatchEvent(new CustomEvent(MEAL_OUTBOX_CHANGED_EVENT));
}

export function mealOutboxCount(): number {
  return readOutbox().length;
}

/** Comidas apartadas por falta de permiso. */
export function blockedMealCount(): number {
  return readOutbox().filter((entry) => entry.blocked).length;
}

export function discardBlockedMeals(): void {
  writeOutbox(readOutbox().filter((entry) => !entry.blocked));
}

/**
 * Pone el `client_ref` antes de enviar y lo repite mientras la comida no cambie: reintentar
 * no duplica. Si el usuario corrige algo es otra comida y recibe otro ref.
 */
export function createMealRefKeeper(): (payload: MealEntryCreatePayload) => MealEntryCreatePayload {
  let last = { content: "", ref: "" };
  return (payload) => {
    const content = JSON.stringify(payload);
    if (content !== last.content) last = { content, ref: uid("meal") };
    return { ...payload, client_ref: last.ref };
  };
}

/** Encola una comida para subir después. Conserva el `client_ref` con el que ya se intentó enviar. */
export function enqueueMealEntry(payload: MealEntryCreatePayload): void {
  const entries = readOutbox();
  entries.push({
    id: uid("mealoutbox"),
    payload: { ...payload, client_ref: payload.client_ref || uid("meal") },
    created_at_ms: Date.now(),
    attempts: 0,
  });
  writeOutbox(entries);
}

/**
 * Intenta subir todo lo pendiente. Se detiene al primer fallo de red o sesión
 * vencida (no tiene sentido seguir). Una comida sin permiso se aparta sin gastar
 * intentos. Los demás errores del servidor incrementan attempts. Ninguno de los
 * dos bloquea el resto de la cola.
 */
export async function flushMealOutbox(): Promise<{ uploaded: number; remaining: number }> {
  if (flushing) return { uploaded: 0, remaining: mealOutboxCount() };
  flushing = true;
  let uploaded = 0;

  try {
    const entries = readOutbox();
    if (entries.length === 0) return { uploaded: 0, remaining: 0 };

    const keep: MealOutboxEntry[] = [];
    for (const [index, entry] of entries.entries()) {
      try {
        await createDietEntry(entry.payload);
        uploaded += 1;
      } catch (error: unknown) {
        if (isNetworkError(error) || hasStatus(error, 401)) {
          // Sin red o sesión vencida: conservar esta y todas las siguientes tal
          // cual. Gastar intentos con un 401 termina descartando comidas que el
          // usuario si registro, solo porque el token expiro.
          keep.push(entry, ...entries.slice(index + 1));
          break;
        }
        if (hasStatus(error, 403)) {
          // Se reintenta en cada pasada por si el permiso vuelve (p. ej. se reactiva la vista coach).
          keep.push({ ...entry, blocked: true, last_error: (error as Error).message });
          continue;
        }
        const attempts = entry.attempts + 1;
        if (attempts < MAX_ATTEMPTS) {
          keep.push({
            ...entry,
            blocked: false,
            attempts,
            last_error: error instanceof Error ? error.message : String(error),
          });
        } else {
          console.error("Comida descartada del outbox tras demasiados intentos", entry, error);
        }
      }
    }

    // Releer por si se encolo algo durante el flush.
    const fresh = readOutbox();
    const processedIds = new Set(entries.map((e) => e.id));
    const appended = fresh.filter((e) => !processedIds.has(e.id));
    // Lo que el usuario descartó durante el flush no vuelve.
    const freshIds = new Set(fresh.map((e) => e.id));
    const remaining = [...keep.filter((e) => freshIds.has(e.id)), ...appended];
    writeOutbox(remaining);

    return { uploaded, remaining: remaining.length };
  } finally {
    flushing = false;
  }
}

let listenersInstalled = false;

/** Instala flush automático al reconectar y al volver a la pestana. Idempotente. */
export function installMealOutboxAutoFlush(): void {
  if (listenersInstalled) return;
  listenersInstalled = true;

  window.addEventListener("online", () => {
    void flushMealOutbox();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && navigator.onLine && mealOutboxCount() > 0) {
      void flushMealOutbox();
    }
  });
}
