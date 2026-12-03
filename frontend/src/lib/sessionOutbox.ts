import { ApiError, ingestSessions } from "../api";
import { loadJSON, saveJSON, storageAccount, uid } from "./storage";

/**
 * Cola local de sesiones pendientes de subir (soporte offline).
 * El backend deduplica por (athlete_id, start_time), así que reintentar
 * el mismo payload es seguro. La cola es de la cuenta activa (ver `storage.ts`).
 */

export type OutboxEntry = {
  id: string;
  payload: unknown;
  created_at_ms: number;
  attempts: number;
  last_error?: string;
};

const KEY = "coach_ai_session_outbox_v1";

export const OUTBOX_CHANGED_EVENT = "coach-ai:session-outbox-changed";

let flushing = false;

function readOutbox(): OutboxEntry[] {
  const raw = loadJSON<unknown>(KEY, []);
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (entry): entry is OutboxEntry =>
      !!entry && typeof entry === "object" && "id" in entry && "payload" in entry,
  );
}

function writeOutbox(entries: OutboxEntry[]): boolean {
  if (!saveJSON(KEY, entries)) return false;
  window.dispatchEvent(new CustomEvent(OUTBOX_CHANGED_EVENT));
  return true;
}

export function outboxCount(): number {
  return readOutbox().length;
}

/** Encola una sesión. Devuelve false si no se pudo guardar (almacenamiento lleno). */
export function enqueueSessionUpload(payload: unknown): boolean {
  const entries = readOutbox();
  entries.push({
    id: uid("outbox"),
    payload,
    created_at_ms: Date.now(),
    attempts: 0,
  });
  return writeOutbox(entries);
}

/** true si el error es de red (sin respuesta del servidor) y conviene reintentar luego. */
export function isNetworkError(error: unknown): boolean {
  if (error instanceof ApiError) return false;
  return true;
}

/**
 * Intenta subir todo lo pendiente. Nunca borra una sesión que no subió: es un entreno real.
 * - Sin red o token rechazado (401): se detiene y conserva esta y las siguientes sin gastar
 *   intentos; se reintenta al reconectar o al volver a entrar.
 * - Sin permiso (403): el backend lo comprueba por atleta. Conserva esa sesión sin gastar
 *   intentos y sigue con el resto; parar aquí bloquearía para siempre las sesiones propias.
 * - Otro rechazo del servidor (4xx/5xx): suma un intento, la conserva y sigue con el resto.
 *   El aviso "N por subir" de la barra superior sigue a la vista mientras quede alguna.
 * - Si la cuenta cambia a mitad (salir, o un 401 que cierra la sesión), no escribe nada: lo ya
 *   subido se vuelve a enviar después sin duplicarse.
 */
export async function flushSessionOutbox(): Promise<{ uploaded: number; remaining: number }> {
  if (flushing) return { uploaded: 0, remaining: outboxCount() };
  flushing = true;
  const owner = storageAccount();
  let uploaded = 0;

  try {
    const entries = readOutbox();
    if (entries.length === 0) return { uploaded: 0, remaining: 0 };

    const keep: OutboxEntry[] = [];
    for (const [index, entry] of entries.entries()) {
      if (storageAccount() !== owner) return { uploaded, remaining: entries.length - uploaded };
      try {
        await ingestSessions(entry.payload);
        uploaded += 1;
      } catch (error: unknown) {
        if (isNetworkError(error) || (error instanceof ApiError && error.status === 401)) {
          keep.push(entry, ...entries.slice(index + 1));
          break;
        }
        const lastError = error instanceof Error ? error.message : String(error);
        const forbidden = error instanceof ApiError && error.status === 403;
        keep.push({ ...entry, attempts: forbidden ? entry.attempts : entry.attempts + 1, last_error: lastError });
      }
    }

    if (storageAccount() !== owner) return { uploaded, remaining: entries.length - uploaded };

    // Releer por si se encoló algo durante el flush.
    const fresh = readOutbox();
    const processedIds = new Set(entries.map((e) => e.id));
    const appended = fresh.filter((e) => !processedIds.has(e.id));
    writeOutbox([...keep, ...appended]);

    return { uploaded, remaining: keep.length + appended.length };
  } finally {
    flushing = false;
  }
}

let listenersInstalled = false;

/** Instala flush automático al reconectar y al volver a la pestaña. Idempotente. */
export function installSessionOutboxAutoFlush(): void {
  if (listenersInstalled) return;
  listenersInstalled = true;

  window.addEventListener("online", () => {
    void flushSessionOutbox();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && navigator.onLine && outboxCount() > 0) {
      void flushSessionOutbox();
    }
  });
}
