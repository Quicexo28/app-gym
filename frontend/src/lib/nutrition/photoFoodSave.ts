import { ApiError, createDietFood, updateDietFood, type FoodProduct, type FoodProductCreatePayload } from "../../api";
import { uid } from "../storage";
import { PHOTO_FORM_MACRO_KEYS } from "./capture";

/** Lo que ya pasó al guardar el alimento de una foto, para que reintentar no cree otro. */
export type PhotoFoodAttempt = {
  food: FoodProduct | null;
  /** Datos del alimento creado, o de un envío del que no se supo el resultado. */
  sent: FoodProductCreatePayload | null;
  /** Datos corregidos sobre un producto que no se puede editar, ya avisados al usuario. */
  warned: string;
  /** `client_ref` de todos los envíos de este alta: si uno ya se guardó, el servidor no crea otro. */
  ref: string;
};

export function newPhotoFoodAttempt(): PhotoFoodAttempt {
  return { food: null, sent: null, warned: "", ref: uid("food") };
}

function isSameFood(food: FoodProduct, sent: FoodProductCreatePayload): boolean {
  return (
    food.name === sent.name.trim() &&
    (food.brand ?? null) === (sent.brand?.trim() || null) &&
    (food.barcode ?? null) === (sent.barcode?.trim() || null) &&
    (food.serving_label ?? null) === (sent.serving_label?.trim() || null) &&
    food.basis === sent.basis &&
    (["serving_size_g", ...PHOTO_FORM_MACRO_KEYS] as const).every(
      (key) => sent[key] == null || food[key] === sent[key],
    )
  );
}

async function createOnce(attempt: PhotoFoodAttempt, payload: FoodProductCreatePayload): Promise<FoodProduct> {
  const unknown = attempt.sent;
  try {
    attempt.sent = payload;
    const food = await createDietFood({ ...payload, client_ref: attempt.ref });
    // Si el envío sin respuesta sí se guardó, el servidor devuelve ese alimento con sus datos:
    // `sent` debe describirlos para que `ensurePhotoFood` aplique la corrección.
    if (unknown && !isSameFood(food, payload)) attempt.sent = unknown;
    return food;
  } catch (cause: unknown) {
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
