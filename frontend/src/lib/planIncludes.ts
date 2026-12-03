/**
 * Lo que cada plan permite hoy segun el codigo: solo la vista coach cambia
 * (backend `can_use_coach_view`). Sin precios ni invitaciones a pagar: en las
 * apps nativas los pagos no se ofrecen.
 */
const BASE = [
  "Rutinas, registro de sesiones e historial.",
  "Dieta, medidas, cargas y fotos de progreso.",
  "Escenarios de entrenamiento con su nivel de confianza.",
  "Unirte a un coach con un código y compartirle tu progreso.",
];

const COACH = [
  "Vista coach: invitar atletas con un código y crear atletas.",
  "Cartera de atletas y ficha de cada uno, con sus rutinas, progreso y dieta.",
  "Cupo limitado de atletas, visible en «Invitaciones y cupo».",
];

export function planIncludes(plan: string | undefined, canCoachView: boolean): { items: string[]; note: string } {
  return {
    items: canCoachView ? [...BASE, ...COACH] : BASE,
    note: plan === "pro" && !canCoachView ? "Hoy Plus no añade funciones sobre el plan Gratis." : "",
  };
}
