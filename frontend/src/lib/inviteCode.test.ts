import { describe, expect, it } from "vitest";

import { findInviteCode } from "./inviteCode";

describe("findInviteCode", () => {
  it("acepta el código suelto o dentro de un link", () => {
    expect(["K7QX-9MFP", " k7qx-9mfp ", "https://alzo.test/coach/invite?code=K7QX-9MFP"].map(findInviteCode)).toEqual([
      "K7QX-9MFP",
      "K7QX-9MFP",
      "K7QX-9MFP",
    ]);
  });

  it("rechaza otros QR", () => {
    expect(["", "https://example.com", "7701234567890", "ABCDE-FGHJK"].map(findInviteCode)).toEqual([
      null,
      null,
      null,
      null,
    ]);
  });
});
