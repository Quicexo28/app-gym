import { describe, expect, it } from "vitest";

import { dayWindow } from "./steps";
import { phoneStepDays } from "./phoneSteps";

const keys = dayWindow("2026-12-02", 3);

describe("phoneStepDays", () => {
  it("lee la fecha local de Android y los milisegundos de iOS", () => {
    expect(
      phoneStepDays(
        [
          { startDate: "2026-11-30T00:00", value: 4200 },
          { startDate: new Date(2026, 11, 1).getTime(), value: 5100.4 },
        ],
        keys,
      ),
    ).toEqual([
      { date: "2026-11-30", steps: 4200 },
      { date: "2026-12-01", steps: 5100 },
    ]);
  });

  it("no inventa datos: descarta días sin valor, fuera de la ventana o imposibles", () => {
    expect(
      phoneStepDays(
        [
          { startDate: "2026-11-30T00:00" },
          { startDate: "2026-12-01T00:00", value: -1 },
          { startDate: "2026-12-02T00:00", value: 200_001 },
          { startDate: "2026-11-29T00:00", value: 100 },
        ],
        keys,
      ),
    ).toEqual([]);
  });

  it("conserva un día con cero pasos", () => {
    expect(phoneStepDays([{ startDate: "2026-12-02T00:00", value: 0 }], keys)).toEqual([
      { date: "2026-12-02", steps: 0 },
    ]);
  });
});
