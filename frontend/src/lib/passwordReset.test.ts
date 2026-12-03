import { describe, expect, it } from "vitest";

import { readResetToken } from "./passwordReset";

describe("readResetToken", () => {
  it("lee el token del fragmento del enlace", () => {
    expect(readResetToken("#token=Ab9_x-Z0")).toBe("Ab9_x-Z0");
  });

  it("devuelve vacío si el enlace no trae token", () => {
    expect(readResetToken("")).toBe("");
    expect(readResetToken("#")).toBe("");
    expect(readResetToken("#otra=1")).toBe("");
    expect(readResetToken("#token=")).toBe("");
  });
});
