import { Capacitor } from "@capacitor/core";
import { useState } from "react";

import { getBodyMeasurementsHistory, getDietSummary, getSessions, getSteps } from "../api";
import { dietDaysCsv, downloadCsv, measurementsCsv, sessionsCsv, stepsCsv } from "../lib/dataExport";
import { addDays, dayKey } from "../lib/dates";
import { errorMessage } from "../lib/errors";
import { useAthleteAccess } from "../state/athlete";

/** Descarga de los datos propios (nunca los del atleta que un coach tenga seleccionado). */
export default function ExportData() {
  const { subjects } = useAthleteAccess();
  const ownId = subjects.find((subject) => subject.kind === "self")?.id;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // La app nativa no descarga archivos desde la vista web.
  if (Capacitor.isNativePlatform()) return null;

  async function download(filename: string, build: (athleteId: string) => Promise<string>) {
    if (!ownId) return;
    setBusy(true);
    setError("");
    try {
      downloadCsv(filename, await build(ownId));
    } catch (cause: unknown) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  const options = [
    { label: "Sesiones", file: "alzo-sesiones.csv", build: async (id: string) => sessionsCsv(await getSessions(id)) },
    {
      label: "Medidas (últimas 365)",
      file: "alzo-medidas.csv",
      build: async (id: string) => measurementsCsv((await getBodyMeasurementsHistory(id, 365)).items),
    },
    {
      label: "Dieta por día (180 días)",
      file: "alzo-dieta.csv",
      build: async (id: string) =>
        dietDaysCsv((await getDietSummary(id, dayKey(addDays(new Date(), -179)), dayKey(new Date()))).days),
    },
    {
      label: "Pasos (último año)",
      file: "alzo-pasos.csv",
      build: async (id: string) =>
        stepsCsv((await getSteps(id, dayKey(addDays(new Date(), -365)), dayKey(new Date()))).days),
    },
  ];

  return (
    <section className="surface stack compactStack">
      <div className="sectionHead">
        <h3>Mis datos</h3>
        <p>Descarga tus datos en archivos CSV, que se abren con una hoja de cálculo.</p>
      </div>
      <div className="quickActions">
        {options.map((option) => (
          <button
            key={option.file}
            type="button"
            className="btn"
            disabled={busy || !ownId}
            onClick={() => void download(option.file, option.build)}
          >
            {option.label}
          </button>
        ))}
      </div>
      {error ? <div className="message error">{error}</div> : null}
    </section>
  );
}
