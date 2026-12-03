// Formato numérico compartido. Salida idéntica a las copias locales que reemplaza.

/** Redondea a un decimal. */
export function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/** Fracción a porcentaje con signo "+" si es positiva: 0.123 -> "+12.3%". */
export function asPct(value: number): string {
  const rounded = Math.round(value * 1000) / 10;
  return `${rounded > 0 ? "+" : ""}${rounded}%`;
}

/** Kilos con un decimal, sin signo: 82.46 -> "82.5 kg". */
export function kg(value: number): string {
  return `${round1(value)} kg`;
}

/** Kilos con signo "+" si es positivo; "-" si es nulo. */
export function signedKg(value: number | null): string {
  if (value == null) return "-";
  const rounded = round1(value);
  return `${rounded > 0 ? "+" : ""}${rounded} kg`;
}

/** Un rango con extremos iguales no es certeza: el historial no varía lo bastante para medir el margen. */
export function rangeText(low: string, high: string): string {
  return low === high ? "margen no medible: historial demasiado regular" : `entre ${low} y ${high}`;
}

// El motor no pasa de 0.8. Bajo 0.35 queda el historial corto o disperso; desde
// 0.6 hacen falta a la vez muchas sesiones, muchas semanas y poca dispersión.
const MEDIUM_CONFIDENCE = 0.35;
const HIGH_CONFIDENCE = 0.6;

/** Confianza 0..1 en palabras. Los análisis guardados antes no la traen. */
export function confidenceText(value: number | undefined): string {
  if (value == null) return "confianza sin calcular";
  if (value >= HIGH_CONFIDENCE) return "confianza alta";
  return value >= MEDIUM_CONFIDENCE ? "confianza media" : "confianza baja";
}
