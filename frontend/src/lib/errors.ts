import { ApiError } from "../api";

/** Token rechazado o sin permiso (401/403): reintentar no sirve hasta volver a entrar. */
export function isAccessDenied(cause: unknown): boolean {
  return cause instanceof ApiError && (cause.status === 401 || cause.status === 403);
}

/** Texto legible de un error capturado en un `catch` (usa `message` si existe). */
export function errorMessage(cause: unknown): string {
  return String((cause as { message?: string } | null | undefined)?.message || cause);
}
