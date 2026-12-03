import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import RestFloatBar from "./RestFloatBar";
import SessionTimerCard from "./SessionTimerCard";

const noop = vi.fn();

describe("aviso de descanso", () => {
  it("se dibuja dentro de la barra anclada arriba", () => {
    const rest = createElement(RestFloatBar, {
      restTimer: {
        exercise_name: "Sentadilla",
        exercise_index: 0,
        set_index: 0,
        duration_seconds: 90,
        started_at_ms: 0,
        ends_at_ms: 90_000,
        notified: false,
      },
      remainingSecSigned: 60,
      progressPct: 33,
      notificationCapability: "unsupported",
      onRequestNotifications: noop,
      onClose: noop,
    });
    const html = renderToStaticMarkup(
      createElement(SessionTimerCard, {
        sessionTimer: {} as never,
        elapsedSec: 10,
        running: true,
        completed: false,
        started: true,
        onPause: noop,
        onResume: noop,
        children: rest,
      }),
    );

    expect(html.startsWith('<div class="sessionTimerBar"')).toBe(true);
    expect(html).toContain("Sentadilla - Set 1");
  });

  it("no flota sobre el contenido", () => {
    const css = readFileSync(new URL("../../styles/02-sesion.css", import.meta.url), "utf8");
    const rule = /\.restFloatBar \{[^}]*\}/.exec(css)?.[0] ?? "";
    expect(rule).not.toBe("");
    expect(rule).not.toMatch(/position:\s*(fixed|absolute)/);
  });
});
