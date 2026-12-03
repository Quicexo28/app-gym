import { describe, expect, it } from "vitest";

import { planIncludes } from "./planIncludes";

describe("planIncludes", () => {
  it("Gratis y Plus incluyen lo mismo, y Plus lo dice", () => {
    expect(planIncludes("pro", false).items).toEqual(planIncludes("free", false).items);
    expect(planIncludes("free", false).note).toBe("");
    expect(planIncludes("pro", false).note).toContain("no añade funciones");
  });

  it("la vista coach solo aparece si la cuenta la permite", () => {
    expect(planIncludes("free", false).items.join(" ")).not.toContain("Vista coach");
    expect(planIncludes("coach", true).items.join(" ")).toContain("Vista coach");
    // Rol coach o admin con plan Plus: tiene la vista, la nota sobraria.
    expect(planIncludes("pro", true).note).toBe("");
  });

  it("no ofrece comprar ni menciona precios", () => {
    const text = ["free", "pro", "coach"]
      .flatMap((plan) => [planIncludes(plan, true), planIncludes(plan, false)])
      .flatMap((info) => [...info.items, info.note])
      .join(" ");
    expect(text).not.toMatch(/precio|pag[ao]|compr|suscri|mejora|\$/i);
  });
});
