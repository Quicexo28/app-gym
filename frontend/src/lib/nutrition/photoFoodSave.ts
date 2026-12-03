import {
  ApiError,
  createDietFood,
  getDietFoodByBarcode,
  searchDietFoods,
  updateDietFood,
  type FoodProduct,
  type FoodProductCreatePayload,
} from "../../api";
import { PHOTO_FORM_MACRO_KEYS } from "./capture";

/** Lo que ya pasó al guardar el alimento de una foto, para que reintentar no cree otro. */
export type PhotoFoodAttempt = {
  food: FoodProduct | null;
  /** Datos del alimento creado, o de un envío del que no se supo el resultado. */
  sent: FoodProductCreatePayload | null;
  /** Datos corregidos sobre un producto que no se puede editar, ya avisados al usuario. */
  warned: string;
};

export function newPhotoFoodAttempt(): PhotoFoodAttempt {
  return { food: null, sent: null, warned: "" };
}

function isSameFood(food: FoodProduct, sent: FoodProductCreatePayload): boolean {
  return (
    food.name === sent.name.trim() &&
    (food.brand ?? null) === (sent.brand?.trim() || null) &&
    (food.barcode ?? null) === (sent.barcode?.trim() || null) &&
    food.basis === sent.basis &&
    (["serving_size_g", ...PHOTO_FORM_MACRO_KEYS] as const).every(
      (key) => sent[key] == null || food[key] === sent[key],
    )
  );
}

async function createOnce(attempt: PhotoFoodAttempt, payload: FoodProductCreatePayload): Promise<FoodProduct> {
  const unknown = attempt.sent;
  // Sin código de barras el servidor aceptaría un duplicado: se busca antes de repetir.
  if (unknown && !unknown.barcode) {
    const mine = await searchDietFoods({ q: unknown.name, scope: "mine", limit: 50 });
    const found = mine.find((food) => isSameFood(food, unknown));
    if (found) return found;
  }
  try {
    attempt.sent = payload;
    return await createDietFood(payload);
  } catch (cause: unknown) {
    // Con código de barras, el 409 tras un envío sin respuesta suele ser nuestro propio producto.
    if (unknown?.barcode && unknown.barcode === payload.barcode && cause instanceof ApiError && cause.status === 409) {
      const existing = await getDietFoodByBarcode(unknown.barcode);
      if (isSameFood(existing, unknown)) {
        attempt.sent = unknown;
        return existing;
      }
    }
    // Un rechazo claro no deja nada creado; sin red o con error 5xx no se sabe.
    if (cause instanceof ApiError && cause.status < 500) attempt.sent = unknown;
    throw cause;
  }
}

/** Crea el alimento una sola vez y, en los reintentos, le aplica las correcciones. */
export async function ensurePhotoFood(
  attempt: PhotoFoodAttempt,
  payload: FoodProductCreatePayload,
): Promise<FoodProduct> {
  if (!attempt.food) attempt.food = await createOnce(attempt, payload);
  const content = JSON.stringify(payload);
  if (content === JSON.stringify(attempt.sent)) return attempt.food;

  // El código de barras no se puede editar: con otro código es otro producto.
  if ((payload.barcode || null) !== (attempt.sent?.barcode || null)) {
    Object.assign(attempt, newPhotoFoodAttempt());
    return ensurePhotoFood(attempt, payload);
  }
  // Un producto personal lo edita su dueño.
  if (attempt.food.owner_user_id) {
    attempt.food = await updateDietFood(attempt.food.id, payload);
    attempt.sent = payload;
    return attempt.food;
  }
  // El catálogo compartido solo lo edita un admin.
  if (attempt.warned !== content) {
    attempt.warned = content;
    throw new Error(
      "El alimento ya quedó creado en el catálogo compartido con los datos anteriores y no se puede cambiar desde aquí. " +
        "Pulsa «Registrar alimento» otra vez para registrar la comida con él.",
    );
  }
  return attempt.food;
}
