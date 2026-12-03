import { describe, expect, it } from "vitest";

import { draftOutsideAthleteList, otherAthleteDraft } from "./activeDraft";

const capture = (athleteId: string) => ({ athleteId, step: "capture_session" });

describe("otherAthleteDraft — empezar una sesión pisaría otra", () => {
  it("devuelve la sesión en curso de otro atleta", () => {
    const draft = capture("ath_2");

    expect(otherAthleteDraft(draft, "ath_1")).toBe(draft);
  });

  it("no avisa si la sesión es del mismo atleta (se retoma)", () => {
    expect(otherAthleteDraft(capture("ath_1"), "ath_1")).toBeNull();
  });

  it("no avisa sin sesión o con un borrador que no está en captura", () => {
    expect(otherAthleteDraft(null, "ath_1")).toBeNull();
    expect(otherAthleteDraft({ athleteId: "ath_2", step: "pick_routine" }, "ath_1")).toBeNull();
  });
});

describe("draftOutsideAthleteList — la barra ofrece descartar", () => {
  it("si el atleta de la sesión no está en la lista confirmada", () => {
    expect(draftOutsideAthleteList(capture("ath_gone"), ["ath_1", "ath_2"], true)).toBe(true);
  });

  it("no si el atleta está en la lista", () => {
    expect(draftOutsideAthleteList(capture("ath_2"), ["ath_1", "ath_2"], true)).toBe(false);
  });

  it("no si la lista no está confirmada (sin señal o cargando)", () => {
    expect(draftOutsideAthleteList(capture("ath_gone"), ["ath_1"], false)).toBe(false);
  });

  it("no si la lista está vacía o no hay sesión", () => {
    expect(draftOutsideAthleteList(capture("ath_gone"), [], true)).toBe(false);
    expect(draftOutsideAthleteList(null, ["ath_1"], true)).toBe(false);
  });
});
