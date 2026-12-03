import { describe, expect, it } from "vitest";

import { formatWeight, parseWeightKg } from "./units";

describe("parseWeightKg", () => {
  it("convierte libras a kg al guardar", () => {
    expect(parseWeightKg("180", "lb")).toBeCloseTo(81.647, 3);
    expect(formatWeight(parseWeightKg("180", "lb")!, "lb")).toBe("180 lb");
  });

  it("deja los kg igual y admite coma decimal", () => {
    expect(parseWeightKg(" 72,5 ", "kg")).toBe(72.5);
  });

  it("sin numero no guarda peso", () => {
    expect(parseWeightKg("", "kg")).toBeUndefined();
    expect(parseWeightKg("abc", "lb")).toBeUndefined();
  });
});
