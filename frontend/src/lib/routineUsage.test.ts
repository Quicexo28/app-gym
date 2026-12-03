import { describe, expect, it } from "vitest";

import type { SessionRecord } from "../api";
import { daysAgoLabel, lastDoneByRoutine } from "./routineUsage";

const session = (start_time: string, routine_name: string) =>
  ({ start_time, meta: { routine_name }, exercises: [] }) as unknown as SessionRecord;

describe("routineUsage", () => {
  it("se queda con la fecha mas reciente de cada rutina", () => {
    const map = lastDoneByRoutine([
      session("2026-11-20T12:00:00", "A"),
      session("2026-11-24T12:00:00", "A"),
      session("2026-11-21T12:00:00", "B"),
    ]);
    expect([map.get("A"), map.get("B")]).toEqual(["2026-11-24", "2026-11-21"]);
  });

  it("describe la distancia en dias", () => {
    const now = new Date(2026, 10, 26, 8);
    expect([daysAgoLabel("2026-11-26", now), daysAgoLabel("2026-11-25", now), daysAgoLabel("2026-11-21", now)]).toEqual([
      "hoy",
      "ayer",
      "hace 5 días",
    ]);
  });
});
