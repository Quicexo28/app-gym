import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../api", () => {
  class ApiError extends Error {
    status: number;
    constructor(status: number, detail: string) {
      super(detail);
      this.name = "ApiError";
      this.status = status;
    }
  }
  return { ApiError, getRoutineStore: vi.fn(), putRoutineStore: vi.fn() };
});

import { ApiError } from "../api";
import { readAthleteList, saveAthleteList, type AthleteList } from "./athleteList";
import { isAccessDenied } from "./errors";
import { setStorageAccount } from "./storage";

const LIST: AthleteList = {
  subjects: [
    { id: "ath_self", label: "Mi perfil", kind: "self" },
    { id: "ath_2", label: "Ana", kind: "assigned" },
  ],
  canSwitch: true,
  serverDefault: "ath_2",
};

function makeLocalStorageStub() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  };
}

beforeEach(() => {
  vi.stubGlobal("localStorage", makeLocalStorageStub());
  setStorageAccount(null);
  setStorageAccount("user_a");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("lista de atletas guardada", () => {
  it("la última lista vuelve tal cual para abrir la app sin señal", () => {
    saveAthleteList(LIST);

    expect(readAthleteList()).toEqual(LIST);
  });

  it("es de la cuenta: otra cuenta no la ve", () => {
    saveAthleteList(LIST);

    setStorageAccount("user_b");

    expect(readAthleteList()).toBeNull();
  });

  it("descarta entradas rotas sin perder las buenas", () => {
    localStorage.setItem(
      "coach_ai_athlete_list_v1@user_a",
      JSON.stringify({ subjects: [{ id: "" }, null, { id: "ath_2", label: "Ana", kind: "assigned" }] }),
    );

    expect(readAthleteList()).toEqual({
      subjects: [{ id: "ath_2", label: "Ana", kind: "assigned" }],
      canSwitch: false,
      serverDefault: null,
    });
  });
});

describe("qué fallos impiden usar la lista guardada", () => {
  it("token rechazado (401) o sin permiso (403): no se usa", () => {
    expect(isAccessDenied(new ApiError(401, "Invalid token."))).toBe(true);
    expect(isAccessDenied(new ApiError(403, "Forbidden"))).toBe(true);
  });

  it("sin señal o servidor caído: sí se usa", () => {
    expect(isAccessDenied(new TypeError("Failed to fetch"))).toBe(false);
    expect(isAccessDenied(new ApiError(503, "Service Unavailable"))).toBe(false);
  });
});
