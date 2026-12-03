import { describe, expect, it } from "vitest";

import type { StepDay } from "../api";
import {
  MAX_STEPS_PER_DAY,
  dayWindow,
  formatSteps,
  isInWindow,
  parseStepsInput,
  summarizeSteps,
  windowValues,
} from "./steps";

const day = (date: string, steps: number): StepDay => ({
  date,
  steps,
  source: "manual",
  manual_steps: steps,
  synced_steps: null,
});

describe("dayWindow", () => {
  it("devuelve los días que terminan en el indicado, cruzando meses", () => {
    expect(dayWindow("2026-12-02", 4)).toEqual(["2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02"]);
  });

  it("da 30 días seguidos sin saltos ni repetidos en el cambio de hora", () => {
    const keys = dayWindow("2026-11-15", 30);
    expect(keys).toHaveLength(30);
    expect(new Set(keys).size).toBe(30);
    expect(keys[0]).toBe("2026-10-17");
  });
});

describe("isInWindow", () => {
  it("solo admite días dentro de la ventana cargada", () => {
    const keys = dayWindow("2026-11-27", 30);
    expect(["2026-10-29", "2026-11-27", "2026-10-28", "2026-11-28"].map((key) => isInWindow(key, keys))).toEqual([
      true,
      true,
      false,
      false,
    ]);
    expect(isInWindow("2026-11-27", [])).toBe(false);
  });
});

describe("windowValues y summarizeSteps", () => {
  const keys = ["2026-11-20", "2026-11-21", "2026-11-22", "2026-11-23"];

  it("un día sin dato queda en null, distinto de un día con 0", () => {
    expect(windowValues([day("2026-11-20", 0), day("2026-11-22", 9000)], keys)).toEqual([0, null, 9000, null]);
  });

  it("promedia solo los días con dato", () => {
    expect(summarizeSteps([0, null, 9000, null])).toEqual({ average: 4500, daysWithData: 2, totalDays: 4 });
    expect(summarizeSteps([6000, null, null, null])).toEqual({ average: 6000, daysWithData: 1, totalDays: 4 });
  });

  it("sin datos no inventa un promedio", () => {
    expect(summarizeSteps([null, null])).toEqual({ average: null, daysWithData: 0, totalDays: 2 });
  });

  it("ignora días fuera de la ventana", () => {
    expect(windowValues([day("2026-11-19", 5000)], keys)).toEqual([null, null, null, null]);
  });
});

describe("parseStepsInput", () => {
  it("acepta enteros con o sin separador de miles", () => {
    expect(["8432", " 8.432 ", "8,432", "8 432", "0", "200.000"].map(parseStepsInput)).toEqual([
      8432,
      8432,
      8432,
      8432,
      0,
      MAX_STEPS_PER_DAY,
    ]);
  });

  it("rechaza vacío, negativos, decimales y valores por encima del tope", () => {
    expect(["", "-5", "8,5", "8.43", "12a", "200001", "1.2.3"].map(parseStepsInput)).toEqual([
      null,
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
  });
});

describe("formatSteps", () => {
  it("usa el separador de miles del locale de la app", () => {
    expect(formatSteps(18432)).toBe("18.432");
  });
});
