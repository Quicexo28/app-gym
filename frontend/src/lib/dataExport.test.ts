import { describe, expect, it } from "vitest";

import { stepsCsv, toCsv } from "./dataExport";

describe("toCsv", () => {
  it("entrecomilla comas y comillas, y neutraliza formulas", () => {
    expect(toCsv(["a", "b", "c"], [['uno, "dos"', "=HYPERLINK(1)", -3]])).toBe(
      'a,b,c\r\n"uno, ""dos""",\'=HYPERLINK(1),-3',
    );
  });
});

describe("stepsCsv", () => {
  it("exporta los dos orígenes de cada día y deja vacío el que falta", () => {
    expect(
      stepsCsv([
        { date: "2026-11-20", steps: 7000, source: "manual", manual_steps: 7000, synced_steps: 9100 },
        { date: "2026-11-21", steps: 0, source: "synced", manual_steps: null, synced_steps: 0 },
      ]),
    ).toBe("fecha,pasos_manual,pasos_telefono\r\n2026-11-20,7000,9100\r\n2026-11-21,,0");
  });
});
