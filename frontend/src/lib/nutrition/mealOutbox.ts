import { ApiError, createDietEntry, type MealEntryCreatePayload } from "../../api";
import { isNetworkError } from "../sessionOutbox";
import { loadJSON, saveJSON, storageAccount, uid } from "../storage";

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
 * La cola es de la cuenta activa (ver `storage.ts`).
 */

export type MealOutboxEntry = {
  id: string;
  payload: MealEntryCreatePayload;
  created_at_ms: number;
  attempts: number;
  /** Presente si el servidor la rechazó alguna vez. */
  last_error?: string;
};

const KEY = "coach_ai_meal_outbox_v1";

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

/** Comidas que el servidor rechazó: siguen en la cola hasta que suban o el usuario las descarte. */
export function stuckMeals(): MealOutboxEntry[] {
  return readOutbox().filter((entry) => entry.last_error !== undefined);
}

/** Descarta solo las comidas indicadas (las que el usuario vio al confirmar). */
export function discardMeals(ids: string[]): void {
  writeOutbox(readOutbox().filter((entry) => !ids.includes(entry.id)));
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
 * Intenta subir todo lo pendiente. Nunca borra una comida que no subió. Mismo criterio que
 * `flushSessionOutbox`:
 * - Sin red o token rechazado (401): se detiene y conserva esta y las siguientes sin gastar intentos.
 * - Sin permiso (403): la conserva sin gastar intentos y sigue; se reintenta por si el permiso vuelve.
 * - Otro rechazo del servidor: suma un intento, la conserva y sigue.
 * - Si la cuenta cambia a mitad, no sube más ni escribe nada: lo ya subido no se duplica (`client_ref`).
 */
export async function flushMealOutbox(): Promise<{ uploaded: number; remaining: number }> {
  if (flushing) return { uploaded: 0, remaining: mealOutboxCount() };
  flushing = true;
  const owner = storageAccount();
  let uploaded = 0;

  try {
    const entries = readOutbox();
    if (entries.length === 0) return { uploaded: 0, remaining: 0 };

    const keep: MealOutboxEntry[] = [];
    for (const [index, entry] of entries.entries()) {
      if (storageAccount() !== owner) return { uploaded, remaining: entries.length - uploaded };
      try {
        await createDietEntry(entry.payload);
        uploaded += 1;
      } catch (error: unknown) {
        if (isNetworkError(error) || hasStatus(error, 401)) {
          keep.push(entry, ...entries.slice(index + 1));
          break;
        }
        const lastError = error instanceof Error ? error.message : String(error);
        const attempts = hasStatus(error, 403) ? entry.attempts : entry.attempts + 1;
        keep.push({ ...entry, attempts, last_error: lastError });
      }
    }

    if (storageAccount() !== owner) return { uploaded, remaining: entries.length - uploaded };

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
