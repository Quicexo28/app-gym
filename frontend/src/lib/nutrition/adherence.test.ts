import { describe, expect, it } from "vitest";

import { targetAdherence } from "./adherence";

const day = (energy_kcal: number) => ({ totals: { energy_kcal } });

describe("targetAdherence", () => {
  it("un dia muy por debajo del objetivo no cuenta como cerca", () => {
    expect(targetAdherence([day(1100), day(2200), day(2500), day(2750), day(2800)], 2500)).toEqual({
      near: 2,
      below: 2,
      above: 1,
    });
  });
});
