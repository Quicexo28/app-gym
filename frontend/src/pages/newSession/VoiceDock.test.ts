import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const flag = vi.hoisted(() => ({ enabled: false }));

vi.mock("../../lib/session/voice", () => ({
  get ENABLE_OFFLINE_VOICE_CAPTURE() {
    return flag.enabled;
  },
  voiceStatusLabel: () => "",
}));
vi.mock("../../lib/session/format", () => ({ formatExerciseNameForCard: (name: string) => name }));

import VoiceDock from "./VoiceDock";

const html = () => renderToStaticMarkup(createElement(VoiceDock, { open: false } as ComponentProps<typeof VoiceDock>));

describe("VoiceDock", () => {
  it("con la voz desactivada no muestra el boton", () => {
    flag.enabled = false;
    expect(html()).toBe("");
  });

  it("con la voz activada si lo muestra", () => {
    flag.enabled = true;
    expect(html()).toContain("Abrir asistencia por voz");
  });
});
