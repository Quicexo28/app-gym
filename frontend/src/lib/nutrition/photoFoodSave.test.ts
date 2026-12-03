import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  createDietFood: vi.fn(),
  getDietFoodByBarcode: vi.fn(),
  searchDietFoods: vi.fn(),
  updateDietFood: vi.fn(),
}));

vi.mock("../../api", () => {
  class ApiError extends Error {
    status: number;
    constructor(status: number, detail: string) {
      super(detail);
      this.status = status;
    }
  }
  return { ApiError, ...api };
});

import { ApiError, type FoodProductCreatePayload } from "../../api";
import { ensurePhotoFood, newPhotoFoodAttempt } from "./photoFoodSave";

const payload: FoodProductCreatePayload = { name: "Arepa", brand: null, barcode: null, basis: "per_100g", protein_g: 5 };
const personal = { ...payload, id: "food-1", owner_user_id: "u1" };
const shared = { ...payload, id: "food-2", owner_user_id: null, barcode: "770" };

beforeEach(() => {
  for (const mock of Object.values(api)) mock.mockReset();
});

describe("ensurePhotoFood: reintentar no duplica", () => {
  it("si ya se creo, el reintento reutiliza el alimento", async () => {
    api.createDietFood.mockResolvedValue(personal);
    const attempt = newPhotoFoodAttempt();

    await ensurePhotoFood(attempt, payload);
    const food = await ensurePhotoFood(attempt, payload);

    expect(food.id).toBe("food-1");
    expect(api.createDietFood).toHaveBeenCalledTimes(1);
  });

  it("si se perdio la respuesta, lo busca entre los propios antes de crear otro", async () => {
    api.createDietFood.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    api.searchDietFoods.mockResolvedValue([personal]);
    const attempt = newPhotoFoodAttempt();

    await expect(ensurePhotoFood(attempt, payload)).rejects.toThrow("Failed to fetch");
    const food = await ensurePhotoFood(attempt, payload);

    expect(food.id).toBe("food-1");
    expect(api.createDietFood).toHaveBeenCalledTimes(1);
  });

  it("con codigo de barras, un 409 tras perder la respuesta recupera el producto", async () => {
    api.createDietFood
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockRejectedValueOnce(new ApiError(409, "exists"));
    api.getDietFoodByBarcode.mockResolvedValue(shared);
    const attempt = newPhotoFoodAttempt();
    const withBarcode = { ...payload, barcode: "770" };

    await expect(ensurePhotoFood(attempt, withBarcode)).rejects.toThrow();

    expect((await ensurePhotoFood(attempt, withBarcode)).id).toBe("food-2");
  });

  it("un 409 sin envio previo no adopta el producto de otro", async () => {
    api.createDietFood.mockRejectedValue(new ApiError(409, "exists"));

    await expect(ensurePhotoFood(newPhotoFoodAttempt(), { ...payload, barcode: "770" })).rejects.toThrow("exists");
    expect(api.getDietFoodByBarcode).not.toHaveBeenCalled();
  });

  it("una correccion sobre un alimento propio lo actualiza", async () => {
    api.createDietFood.mockResolvedValue(personal);
    api.updateDietFood.mockResolvedValue({ ...personal, protein_g: 7 });
    const attempt = newPhotoFoodAttempt();

    await ensurePhotoFood(attempt, payload);
    await ensurePhotoFood(attempt, { ...payload, protein_g: 7 });

    expect(api.updateDietFood).toHaveBeenCalledWith("food-1", { ...payload, protein_g: 7 });
    expect(api.createDietFood).toHaveBeenCalledTimes(1);
  });

  it("agregar un codigo de barras crea el producto con el codigo: el PATCH no lo guarda", async () => {
    api.createDietFood.mockResolvedValueOnce(personal).mockResolvedValueOnce(shared);
    const attempt = newPhotoFoodAttempt();

    await ensurePhotoFood(attempt, payload);
    const food = await ensurePhotoFood(attempt, { ...payload, barcode: "770" });

    expect(food.id).toBe("food-2");
    expect(api.createDietFood).toHaveBeenLastCalledWith({ ...payload, barcode: "770" });
    expect(api.updateDietFood).not.toHaveBeenCalled();
  });

  it("una correccion sobre un producto compartido avisa antes de usar los datos anteriores", async () => {
    api.createDietFood.mockResolvedValue(shared);
    const attempt = newPhotoFoodAttempt();
    const original = { ...payload, barcode: "770" };
    const edited = { ...original, protein_g: 7 };

    await ensurePhotoFood(attempt, original);

    await expect(ensurePhotoFood(attempt, edited)).rejects.toThrow("catálogo compartido");
    expect((await ensurePhotoFood(attempt, edited)).id).toBe("food-2");
    expect(api.createDietFood).toHaveBeenCalledTimes(1);
  });
});
