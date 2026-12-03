import { describe, expect, it, vi } from "vitest";

vi.mock("./auth", () => ({ useAuth: vi.fn() }));

import { undoItemsFor } from "./undo";

describe("undoItemsFor", () => {
  const items = [
    { id: "1", account: "user_a" },
    { id: "2", account: "user_b" },
  ];

  it("cada cuenta ve solo sus deshacer", () => {
    expect(undoItemsFor(items, "user_b").map((item) => item.id)).toEqual(["2"]);
    expect(undoItemsFor(items, null)).toEqual([]);
    expect(undoItemsFor(items, "user_a").map((item) => item.id)).toEqual(["1"]);
  });
});
