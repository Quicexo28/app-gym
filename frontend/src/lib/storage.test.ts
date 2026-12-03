import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { getRoutineStoreMock, putRoutineStoreMock } = vi.hoisted(() => ({
  getRoutineStoreMock: vi.fn(),
  putRoutineStoreMock: vi.fn(),
}));

vi.mock("../api", () => ({
  getRoutineStore: getRoutineStoreMock,
  putRoutineStore: putRoutineStoreMock,
}));

type StorageModule = typeof import("./storage");

const DRAFT_KEY = "coach_ai_active_session_v1";
const OUTBOX_KEY = "coach_ai_session_outbox_v1";
const ROUTINES_KEY = "coach_ai_routines_v1";
const MIGRATED_KEY = "coach_ai_storage_by_account_v1";

// Node no trae localStorage. `limit` simula el almacenamiento lleno: cuenta caracteres de
// claves y valores, como hacen los navegadores.
function makeLocalStorageStub(limit = Infinity) {
  const store = new Map<string, string>();
  const used = () => [...store].reduce((acc, [key, value]) => acc + key.length + value.length, 0);
  return {
    store,
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => {
      const previous = store.get(key);
      const next = used() - (previous === undefined ? 0 : key.length + previous.length) + key.length + value.length;
      if (next > limit) throw new Error("QuotaExceededError");
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  };
}

let localStorageStub: ReturnType<typeof makeLocalStorageStub>;
let storage: StorageModule;

async function freshStorage(limit = Infinity): Promise<void> {
  localStorageStub = makeLocalStorageStub(limit);
  vi.stubGlobal("localStorage", localStorageStub);
  vi.stubGlobal("window", new EventTarget());
  // Estado del módulo (cuenta activa, envío de rutinas) limpio en cada prueba.
  vi.resetModules();
  storage = await import("./storage");
}

beforeEach(async () => {
  getRoutineStoreMock.mockReset();
  putRoutineStoreMock.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  await freshStorage();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("datos por cuenta", () => {
  it("la cuenta siguiente no ve la sesión activa de la anterior", () => {
    storage.setStorageAccount("user_a");
    storage.saveJSON(DRAFT_KEY, { athleteId: "ath_a" });

    storage.setStorageAccount("user_b");

    expect(storage.loadJSON(DRAFT_KEY, null)).toBeNull();
  });

  it("salir no borra los datos: al volver a entrar (token vencido) siguen ahí", () => {
    storage.setStorageAccount("user_a");
    storage.saveJSON(DRAFT_KEY, { athleteId: "ath_a" });

    storage.setStorageAccount(null);
    storage.removeKey(DRAFT_KEY);
    storage.setStorageAccount("user_a");

    expect(storage.loadJSON(DRAFT_KEY, null)).toEqual({ athleteId: "ath_a" });
  });

  it("las rutinas se guardan aparte por cuenta", () => {
    storage.setStorageAccount("user_a");
    storage.saveRoutines([{ id: "rt_1", name: "Pierna", exercises: [], created_at_utc: "2026-01-01" }], "ath_a");

    storage.setStorageAccount("user_b");
    expect(storage.loadRoutines("ath_a")).toEqual([]);

    storage.setStorageAccount("user_a");
    expect(storage.loadRoutines("ath_a").map((routine) => routine.name)).toEqual(["Pierna"]);
  });

  it("las claves que no son de una cuenta (ajustes) se comparten como antes", () => {
    storage.setStorageAccount("user_a");
    storage.saveJSON("coach_ai_user_prefs_v1", { theme: "dark" });

    storage.setStorageAccount("user_b");

    expect(storage.loadJSON("coach_ai_user_prefs_v1", null)).toEqual({ theme: "dark" });
  });

  it("sin cuenta usa la clave tal cual", () => {
    storage.saveJSON(OUTBOX_KEY, []);

    expect(localStorageStub.getItem(OUTBOX_KEY)).toBe("[]");
  });
});

describe("paso de las claves de antes a la cuenta", () => {
  it("la primera cuenta se queda con lo guardado sin cuenta y no se pierde nada", async () => {
    localStorageStub.setItem(DRAFT_KEY, JSON.stringify({ athleteId: "ath_a" }));
    localStorageStub.setItem(OUTBOX_KEY, JSON.stringify([{ id: "o1", payload: {} }]));

    storage.setStorageAccount("user_a");

    expect(storage.loadJSON(DRAFT_KEY, null)).toEqual({ athleteId: "ath_a" });
    expect(storage.loadJSON(OUTBOX_KEY, [])).toEqual([{ id: "o1", payload: {} }]);
    expect(localStorageStub.getItem(DRAFT_KEY)).toBeNull();
    expect(localStorageStub.getItem(MIGRATED_KEY)).toBe("1");
  });

  it("se hace una sola vez: lo escrito sin sesión no pasa a la cuenta siguiente", () => {
    storage.setStorageAccount("user_a");
    storage.setStorageAccount(null);
    storage.saveJSON(DRAFT_KEY, { athleteId: "ath_a" });

    storage.setStorageAccount("user_b");

    expect(storage.loadJSON(DRAFT_KEY, null)).toBeNull();
  });

  it("con el almacenamiento casi lleno mueve el valor (una copia no cabría)", async () => {
    const value = JSON.stringify([{ id: "o1", payload: { sets: "x".repeat(200) } }]);
    // Cabe el valor una vez (con la clave más larga), no dos.
    await freshStorage(OUTBOX_KEY.length + "@user_a".length + value.length + 10);
    localStorageStub.setItem(OUTBOX_KEY, value);

    storage.setStorageAccount("user_a");

    expect(localStorageStub.getItem(`${OUTBOX_KEY}@user_a`)).toBe(value);
    expect(localStorageStub.getItem(OUTBOX_KEY)).toBeNull();
  });

  it("si ni moviendo cabe, deja el valor donde estaba y lo reintenta en la próxima entrada", async () => {
    const value = JSON.stringify([{ id: "o1", payload: {} }]);
    await freshStorage(OUTBOX_KEY.length + value.length);
    localStorageStub.setItem(OUTBOX_KEY, value);

    storage.setStorageAccount("user_a");

    expect(localStorageStub.getItem(OUTBOX_KEY)).toBe(value);
    expect(localStorageStub.getItem(MIGRATED_KEY)).toBeNull();
  });
});

describe("catálogo de ejercicios por cuenta", () => {
  const CATALOG_KEY = "coach_ai_exercise_catalog_v2";
  const item = (owner: string | null) =>
    JSON.stringify([{ id: "ex_1", group: "Pierna", family: "Sentadilla", scope: "custom", owner_user_id: owner }]);

  it("cada cuenta tiene su copia", () => {
    storage.setStorageAccount("user_a");
    storage.saveExerciseCatalog(JSON.parse(item("user_a")));

    storage.setStorageAccount("user_b");

    expect(storage.loadExerciseCatalog()).toEqual([]);
  });

  it("en un equipo ya separado por cuenta, la copia de antes no se pierde", () => {
    localStorageStub.setItem(MIGRATED_KEY, "1");
    localStorageStub.setItem(CATALOG_KEY, item(null));

    storage.setStorageAccount("user_a");

    expect(storage.loadExerciseCatalog()).toHaveLength(1);
    storage.setStorageAccount("user_b");
    expect(storage.loadExerciseCatalog()).toEqual([]);
  });

  it("si tiene ejercicios propios de otra cuenta, pasa a quien los creó", () => {
    localStorageStub.setItem(CATALOG_KEY, item("user_a"));

    storage.setStorageAccount("user_b");
    expect(storage.loadExerciseCatalog()).toEqual([]);

    storage.setStorageAccount("user_a");
    expect(storage.loadExerciseCatalog()).toHaveLength(1);
  });
});

describe("sincronización de rutinas al cambiar de cuenta", () => {
  it("un envío pendiente de la cuenta anterior no sale con la cuenta siguiente", async () => {
    vi.useFakeTimers();
    getRoutineStoreMock.mockResolvedValue({ scopes: {} });
    storage.setStorageAccount("user_a");
    await storage.hydrateRoutinesFromBackend();
    storage.saveRoutines([{ id: "rt_1", name: "Pierna", exercises: [], created_at_utc: "2026-01-01" }], "ath_a");

    storage.setStorageAccount("user_b");
    await vi.advanceTimersByTimeAsync(5_000);

    expect(putRoutineStoreMock).not.toHaveBeenCalled();
    // La marca de pendiente de A sigue: se sube cuando A vuelva a entrar.
    expect(localStorageStub.getItem("coach_ai_routines_dirty_v1@user_a")).toBe("1");
  });

  it("si la cuenta cambia mientras llegan las rutinas remotas, no se guardan en la cuenta nueva", async () => {
    let resolveRemote: (value: unknown) => void = () => {};
    getRoutineStoreMock.mockReturnValue(new Promise((resolve) => (resolveRemote = resolve)));
    storage.setStorageAccount("user_a");
    const hydrating = storage.hydrateRoutinesFromBackend();

    storage.setStorageAccount("user_b");
    resolveRemote({ scopes: { ath_a: [{ id: "rt_1", name: "Pierna", exercises: [] }] } });
    await hydrating;

    expect(storage.loadJSON(ROUTINES_KEY, null)).toBeNull();
  });
});
