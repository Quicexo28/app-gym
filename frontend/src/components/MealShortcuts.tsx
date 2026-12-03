import { useState } from "react";

import {
  createDietEntry,
  createDietEntriesFromPreset,
  createDietPreset,
  type MealEntry,
  type MealPreset,
  type MealSlot,
} from "../api";
import { errorMessage } from "../lib/errors";
import { entryToPresetItem, mealEntryToCreatePayload } from "../lib/nutrition/dietApi";

/** Atajos de una comida: repetir la de ayer, usar una guardada o guardar la actual como habitual. */
export default function MealShortcuts({
  athleteId,
  slot,
  slotLabel,
  consumedAt,
  entries,
  yesterday,
  presets,
  onLogged,
  onSaved,
}: {
  athleteId: string;
  slot: MealSlot;
  slotLabel: string;
  consumedAt: string;
  /** Alimentos de esta comida en el dia visible. */
  entries: MealEntry[];
  /** Alimentos de esta comida el dia anterior. */
  yesterday: MealEntry[];
  presets: MealPreset[];
  onLogged: () => void;
  onSaved: () => void;
}) {
  const [panel, setPanel] = useState<"none" | "pick" | "save">("none");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function run(action: () => Promise<unknown>, done: () => void, success = "") {
    setBusy(true);
    setMessage("");
    try {
      await action();
      setPanel("none");
      setMessage(success);
      done();
    } catch (cause: unknown) {
      setMessage(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  const repeatYesterday = () =>
    run(async () => {
      // En orden y de una en una: si una falla, las anteriores quedan visibles en la lista.
      for (const entry of yesterday) {
        await createDietEntry({ ...mealEntryToCreatePayload(entry), athlete_id: athleteId, consumed_at: consumedAt });
      }
    }, onLogged);

  const empty = entries.length === 0;
  if (empty && yesterday.length === 0 && presets.length === 0) return null;

  return (
    <div className="mealShortcuts">
      <div className="quickActions">
        {empty && yesterday.length > 0 ? (
          <button type="button" className="btn btnSlim" disabled={busy} onClick={() => void repeatYesterday()}>
            ↻ Repetir de ayer
          </button>
        ) : null}
        {empty && presets.length > 0 ? (
          <button
            type="button"
            className="btn btnSlim"
            aria-expanded={panel === "pick"}
            onClick={() => setPanel(panel === "pick" ? "none" : "pick")}
          >
            ★ Comidas guardadas
          </button>
        ) : null}
        {!empty ? (
          <button
            type="button"
            className="linkBtn"
            aria-expanded={panel === "save"}
            onClick={() => {
              setName(slotLabel);
              setPanel(panel === "save" ? "none" : "save");
            }}
          >
            ★ Guardar como comida habitual
          </button>
        ) : null}
      </div>

      {panel === "pick" ? (
        <div className="quickActions">
          {presets.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className="chipButton"
              disabled={busy}
              onClick={() =>
                void run(
                  () =>
                    createDietEntriesFromPreset({
                      athlete_id: athleteId,
                      preset_id: preset.id,
                      meal_slot: slot,
                      consumed_at: consumedAt,
                    }),
                  onLogged,
                )
              }
            >
              {`${preset.name} (${preset.items.length})`}
            </button>
          ))}
        </div>
      ) : null}

      {panel === "save" ? (
        <div className="hstack">
          <input
            className="input"
            aria-label="Nombre de la comida habitual"
            value={name}
            maxLength={200}
            onChange={(e) => setName(e.target.value)}
          />
          <button
            type="button"
            className="btn btnSlim primary"
            disabled={busy || !name.trim()}
            onClick={() =>
              void run(
                () => createDietPreset({ name: name.trim(), meal_slot: slot, items: entries.map(entryToPresetItem) }),
                onSaved,
                "Comida guardada.",
              )
            }
          >
            Guardar
          </button>
        </div>
      ) : null}

      {message ? <p className="small" aria-live="polite">{message}</p> : null}
    </div>
  );
}
