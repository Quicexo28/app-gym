// Mismo alfabeto y formato que `generate_invite_code` (backend).
const INVITE_CODE = /(?<![A-Z0-9])[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}(?![A-Z0-9])/;

/** Saca el código de invitación de un texto escaneado (código suelto o link); `null` si no hay. */
export function findInviteCode(text: string): string | null {
  return INVITE_CODE.exec(text.toUpperCase())?.[0] ?? null;
}
