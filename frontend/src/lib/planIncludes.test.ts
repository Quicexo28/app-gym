import { describe, expect, it } from "vitest";

import { planIncludes } from "./planIncludes";

describe("planIncludes", () => {
  it("sin vista coach lista lo básico: ningún plan queda vacío", () => {
    expect(planIncludes(false).length).toBeGreaterThan(0);
    expect(planIncludes(false).join(" ")).not.toMatch(/Plus|no añade/);
  });

  it("la vista coach solo aparece si la cuenta la permite", () => {
    expect(planIncludes(false).join(" ")).not.toContain("Vista coach");
    expect(planIncludes(true).join(" ")).toContain("Vista coach");
  });

  it("no ofrece comprar ni menciona precios", () => {
    const text = [...planIncludes(true), ...planIncludes(false)].join(" ");
    expect(text).not.toMatch(/precio|pag[ao]|compr|suscri|mejora|\$/i);
  });
});
