import { describe, expect, it } from "vitest";

import {
  canSaveTargets,
  defaultMealLabel,
  energyFromMacros,
  entriesLoadedFor,
  mealSlotsForDay,
  mealSlotsFromTargets,
  nextFreeMealSlot,
  resizeMealLabels,
  solveMissingMacro,
  targetsToPayload,
  type MacroValues,
} from "./dietApi";
import type { MealEntry, NutritionTarget } from "../../api";

function makeTargets(overrides: Partial<NutritionTarget> = {}): NutritionTarget {
  return {
    athlete_id: "athlete_1",
    energy_kcal: 2000,
    protein_g: 150,
    carbs_g: 200,
    fat_g: 60,
    fiber_g: 30,
    micronutrient_targets: { iron_mg: 18 },
    meal_labels: ["Desayuno propio", "Comida 2"],
    updated_at_utc: null,
    ...overrides,
  };
}

function macros(values: Partial<MacroValues>): MacroValues {
  return { energy_kcal: null, protein_g: null, carbs_g: null, fat_g: null, ...values };
}

describe("energyFromMacros", () => {
  it("aplica 4 kcal/g a proteina y carbos, 9 kcal/g a grasa", () => {
    expect(energyFromMacros(150, 200, 60)).toBe(150 * 4 + 200 * 4 + 60 * 9);
  });
});

describe("solveMissingMacro", () => {
  it("deduce las kcal cuando faltan (redondeadas al entero)", () => {
    expect(solveMissingMacro(macros({ protein_g: 150, carbs_g: 200, fat_g: 60 }))).toEqual({
      key: "energy_kcal",
      value: 1940,
    });
  });

  it("deduce el macro que falta despejando la ecuacion", () => {
    expect(solveMissingMacro(macros({ energy_kcal: 1940, carbs_g: 200, fat_g: 60 }))).toEqual({
      key: "protein_g",
      value: 150,
    });
    expect(solveMissingMacro(macros({ energy_kcal: 1940, protein_g: 150, fat_g: 60 }))).toEqual({
      key: "carbs_g",
      value: 200,
    });
    expect(solveMissingMacro(macros({ energy_kcal: 1940, protein_g: 150, carbs_g: 200 }))).toEqual({
      key: "fat_g",
      value: 60,
    });
  });

  it("redondea los gramos a un decimal", () => {
    expect(solveMissingMacro(macros({ energy_kcal: 2000, protein_g: 150, carbs_g: 200 }))).toEqual({
      key: "fat_g",
      value: 66.7,
    });
  });

  it("null si no falta exactamente un valor", () => {
    expect(solveMissingMacro(macros({ energy_kcal: 2000, protein_g: 150, carbs_g: 200, fat_g: 60 }))).toBeNull();
    expect(solveMissingMacro(macros({ energy_kcal: 2000, protein_g: 150 }))).toBeNull();
    expect(solveMissingMacro(macros({}))).toBeNull();
  });

  it("null si los macros ya se pasan de las kcal (el faltante daria negativo)", () => {
    expect(solveMissingMacro(macros({ energy_kcal: 500, protein_g: 150, carbs_g: 200 }))).toBeNull();
  });

  it("null si algun valor no es finito", () => {
    expect(solveMissingMacro(macros({ energy_kcal: Number.NaN, protein_g: 150, carbs_g: 200 }))).toBeNull();
  });
});

describe("mealSlotsFromTargets", () => {
  it("usa los nombres configurados, con ids estables `comida_N`", () => {
    expect(mealSlotsFromTargets(makeTargets())).toEqual([
      { key: "comida_1", label: "Desayuno propio" },
      { key: "comida_2", label: "Comida 2" },
    ]);
  });

  it("sin `meal_labels` cae en 3 comidas genericas", () => {
    expect(mealSlotsFromTargets(makeTargets({ meal_labels: null }))).toEqual([
      { key: "comida_1", label: defaultMealLabel(0) },
      { key: "comida_2", label: defaultMealLabel(1) },
      { key: "comida_3", label: defaultMealLabel(2) },
    ]);
  });
});

describe("targetsToPayload", () => {
  it("conserva el resto de la fila al cambiar un solo campo (PUT reemplaza todo)", () => {
    const payload = targetsToPayload("athlete_1", makeTargets(), { meal_labels: ["Solo una"] });
    expect(payload).toEqual({
      athlete_id: "athlete_1",
      energy_kcal: 2000,
      protein_g: 150,
      carbs_g: 200,
      fat_g: 60,
      fiber_g: 30,
      micronutrient_targets: { iron_mg: 18 },
      meal_labels: ["Solo una"],
    });
  });

  it("sin objetivos previos manda nulls explicitos", () => {
    expect(targetsToPayload("athlete_1", null)).toEqual({
      athlete_id: "athlete_1",
      energy_kcal: null,
      protein_g: null,
      carbs_g: null,
      fat_g: null,
      fiber_g: null,
      micronutrient_targets: null,
      meal_labels: null,
    });
  });
});

describe("comida extra de un día", () => {
  const habitual = mealSlotsFromTargets(makeTargets({ meal_labels: null }));

  it("se ve solo en el día donde se agrega, sin cambiar las habituales", () => {
    const today = mealSlotsForDay(habitual, [], ["comida_4"]);
    expect(today.map((slot) => slot.key)).toEqual(["comida_1", "comida_2", "comida_3", "comida_4"]);
    expect(mealSlotsForDay(habitual, [], [])).toEqual(habitual);
  });

  it("sigue visible por sus alimentos y no se duplica", () => {
    const day = mealSlotsForDay(habitual, ["comida_1", "comida_4"], ["comida_4"]);
    expect(day.map((slot) => slot.label)).toEqual(["Comida 1", "Comida 2", "Comida 3", "Comida 4"]);
  });

  it("una segunda extra usa la franja siguiente, y se para en 8", () => {
    expect(nextFreeMealSlot(mealSlotsForDay(habitual, ["comida_4"], []))).toBe("comida_5");
    const full = mealSlotsForDay(habitual, [], ["comida_4", "comida_5", "comida_6", "comida_7", "comida_8"]);
    expect(nextFreeMealSlot(full)).toBeNull();
  });
});

describe("resizeMealLabels", () => {
  it("conserva los nombres, completa los nuevos y respeta 1-8", () => {
    expect(resizeMealLabels(["Desayuno propio"], 3)).toEqual(["Desayuno propio", "Comida 2", "Comida 3"]);
    expect(resizeMealLabels(["A", "B", "C"], 2)).toEqual(["A", "B"]);
    expect(resizeMealLabels(["A"], 0)).toEqual(["A"]);
    expect(resizeMealLabels([], 20)).toHaveLength(8);
  });
});

describe("entriesLoadedFor", () => {
  const items = [{ id: "entry_1" } as MealEntry];
  const loaded = { athleteId: "athlete_1", day: "2026-03-01", items };

  it("entrega los registros del atleta y día pedidos", () => {
    expect(entriesLoadedFor(loaded, "athlete_1", "2026-03-01")).toBe(items);
  });

  it("no entrega nada de otro atleta, otro día o sin carga", () => {
    expect(entriesLoadedFor(loaded, "athlete_2", "2026-03-01")).toEqual([]);
    expect(entriesLoadedFor(loaded, "athlete_1", "2026-03-02")).toEqual([]);
    expect(entriesLoadedFor(undefined, "athlete_1", "2026-03-01")).toEqual([]);
  });
});

describe("canSaveTargets", () => {
  it("solo permite guardar con los objetivos cargados", () => {
    expect(canSaveTargets(null, false)).toBe(false);
    expect(canSaveTargets(makeTargets(), true)).toBe(false);
    expect(canSaveTargets(makeTargets(), false)).toBe(true);
  });
});
