import { describe, expect, it } from "vitest";

import { BODY_SLUGS, emptyBodyValues } from "./bodyMap";
import { groupByFamily, UNGROUPED_SLUGS } from "./muscleFamilies";

describe("groupByFamily", () => {
  it("agrupa en 5 y divide entre la cantidad de musculos de cada grupo", () => {
    const values = emptyBodyValues();
    values.hombro = 6;
    values.cuadricep = 12;
    values.femoral = 12;
    values.gluteo = 12;
    const families = groupByFamily(values);

    expect(families.map((f) => f.label)).toEqual(["Pecho", "Espalda", "Brazos", "Hombros", "Piernas"]);
    const legs = families.find((f) => f.key === "piernas")!;
    expect([legs.total, legs.perMuscle]).toEqual([36, 6]);
    expect(families.find((f) => f.key === "hombro")!.perMuscle).toBe(6);
  });

  it("cada musculo esta en un solo grupo y solo el abdomen queda fuera", () => {
    const grouped = groupByFamily(emptyBodyValues()).flatMap((f) => f.slugs);
    expect(new Set(grouped).size).toBe(grouped.length);
    expect(UNGROUPED_SLUGS).toEqual(["abdomen"]);
    expect(grouped.length + UNGROUPED_SLUGS.length).toBe(BODY_SLUGS.length);
  });
});
