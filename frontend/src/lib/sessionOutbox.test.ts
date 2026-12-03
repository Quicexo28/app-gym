import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// `sessionOutbox.ts`, `errors.ts` y `storage.ts` importan de `../api`: un solo mock cubre los tres.
const { ingestSessionsMock } = vi.hoisted(() => ({ ingestSessionsMock: vi.fn() }));

vi.mock("../api", () => {
  class ApiError extends Error {
    status: number;
    detail: string;
    constructor(status: number, detail: string) {
      super(detail);
      this.name = "ApiError";
      this.status = status;
      this.detail = detail;
    }
  }
  return {
    ApiError,
    ingestSessions: ingestSessionsMock,
    getRoutineStore: vi.fn(),
    putRoutineStore: vi.fn(),
  };
});

import { ApiError } from "../api";
import { enqueueSessionUpload, flushSessionOutbox, outboxCount } from "./sessionOutbox";
import { setStorageAccount } from "./storage";

const OUTBOX_KEY = "coach_ai_session_outbox_v1";

type StoredEntry = { id: string; payload: { start: string }; attempts: number };

function makeLocalStorageStub() {
  const store = new Map<string, string>();
  return {
    store,
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  };
}

let localStorageStub: ReturnType<typeof makeLocalStorageStub>;

function storedEntries(account: string): StoredEntry[] {
  const raw = localStorageStub.getItem(`${OUTBOX_KEY}@${account}`);
  return raw ? (JSON.parse(raw) as StoredEntry[]) : [];
}

beforeEach(() => {
  localStorageStub = makeLocalStorageStub();
  vi.stubGlobal("localStorage", localStorageStub);
  vi.stubGlobal("window", new EventTarget());
  vi.spyOn(console, "error").mockImplementation(() => {});
  ingestSessionsMock.mockReset();
  setStorageAccount(null);
  setStorageAccount("user_a");
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("flushSessionOutbox — nunca borra un entreno", () => {
  it("un 401 detiene la cola y conserva todo sin gastar intentos", async () => {
    enqueueSessionUpload({ start: "s1" });
    enqueueSessionUpload({ start: "s2" });
    ingestSessionsMock.mockRejectedValue(new ApiError(401, "Invalid token."));

    const result = await flushSessionOutbox();

    expect(result).toEqual({ uploaded: 0, remaining: 2 });
    expect(ingestSessionsMock).toHaveBeenCalledTimes(1);
    expect(storedEntries("user_a").map((entry) => entry.attempts)).toEqual([0, 0]);
  });

  it("un 403 (sin acceso a ese atleta) la conserva sin gastar intentos y sigue con las demás", async () => {
    enqueueSessionUpload({ start: "s1" });
    enqueueSessionUpload({ start: "s2" });
    ingestSessionsMock.mockRejectedValueOnce(new ApiError(403, "Forbidden")).mockResolvedValueOnce({});

    const result = await flushSessionOutbox();

    expect(result).toEqual({ uploaded: 1, remaining: 1 });
    expect(storedEntries("user_a").map((entry) => [entry.payload.start, entry.attempts])).toEqual([["s1", 0]]);
  });

  it("un error de servidor repetido 25 veces no la borra", async () => {
    enqueueSessionUpload({ start: "s1" });
    ingestSessionsMock.mockRejectedValue(new ApiError(500, "Internal Server Error"));

    for (let i = 0; i < 25; i += 1) await flushSessionOutbox();

    expect(outboxCount()).toBe(1);
    expect(storedEntries("user_a")[0].attempts).toBe(25);
  });

  it("un rechazo 4xx la conserva y sigue con las demás", async () => {
    enqueueSessionUpload({ start: "s1" });
    enqueueSessionUpload({ start: "s2" });
    ingestSessionsMock.mockRejectedValueOnce(new ApiError(422, "Unprocessable")).mockResolvedValueOnce({});

    const result = await flushSessionOutbox();

    expect(result).toEqual({ uploaded: 1, remaining: 1 });
    expect(storedEntries("user_a").map((entry) => entry.payload.start)).toEqual(["s1"]);
  });

  it("sin red conserva todo", async () => {
    enqueueSessionUpload({ start: "s1" });
    ingestSessionsMock.mockRejectedValue(new TypeError("Failed to fetch"));

    const result = await flushSessionOutbox();

    expect(result).toEqual({ uploaded: 0, remaining: 1 });
  });
});

describe("enqueueSessionUpload", () => {
  it("devuelve false si el almacenamiento está lleno, para no cerrar la sesión", () => {
    localStorageStub.setItem = () => {
      throw new Error("QuotaExceededError");
    };

    expect(enqueueSessionUpload({ start: "s1" })).toBe(false);
  });

  it("devuelve true si quedó guardada", () => {
    expect(enqueueSessionUpload({ start: "s1" })).toBe(true);
  });
});

describe("la cola es de una cuenta", () => {
  it("A encola, sale, B ve 0, A vuelve a entrar y ve 1", () => {
    enqueueSessionUpload({ start: "s1" });

    setStorageAccount(null);
    setStorageAccount("user_b");
    expect(outboxCount()).toBe(0);

    setStorageAccount(null);
    setStorageAccount("user_a");
    expect(outboxCount()).toBe(1);
  });

  it("un 401 a mitad que cierra la sesión no escribe nada en ninguna cola", async () => {
    enqueueSessionUpload({ start: "s1" });
    enqueueSessionUpload({ start: "s2" });
    ingestSessionsMock.mockResolvedValueOnce({}).mockImplementationOnce(async () => {
      setStorageAccount(null); // lo que hace auth.tsx al recibir un 401
      throw new ApiError(401, "Invalid token.");
    });

    await flushSessionOutbox();

    // La cola de A sigue entera: s1 se reenvía luego y el backend no la duplica.
    expect(storedEntries("user_a").map((entry) => entry.payload.start)).toEqual(["s1", "s2"]);
    expect(localStorageStub.getItem(OUTBOX_KEY)).toBeNull();
  });

  it("si la cuenta cambia entre envíos, no sube lo de A con la sesión de B", async () => {
    enqueueSessionUpload({ start: "s1" });
    enqueueSessionUpload({ start: "s2" });
    ingestSessionsMock.mockImplementationOnce(async () => {
      setStorageAccount(null);
      setStorageAccount("user_b");
      return {};
    });

    await flushSessionOutbox();

    expect(ingestSessionsMock).toHaveBeenCalledTimes(1);
    expect(storedEntries("user_b")).toEqual([]);
    expect(storedEntries("user_a")).toHaveLength(2);
  });
});
