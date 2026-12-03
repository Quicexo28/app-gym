// Ruta pública del enlace que llega por correo. El backend arma el enlace con la misma ruta
// (RESET_PAGE_PATH en src/app/api/v1/endpoints/password_reset.py): cámbialas juntas.
export const PASSWORD_RESET_ROUTE = "/restablecer-clave";

export const PASSWORD_MIN_LENGTH = 8;

/** Token del enlace de recuperación. Va tras "#" para que el servidor web nunca lo reciba. */
export function readResetToken(hash: string): string {
  return new URLSearchParams(hash.replace(/^#/, "")).get("token")?.trim() ?? "";
}
