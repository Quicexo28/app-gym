import { Capacitor } from "@capacitor/core";
import { useState } from "react";

import { errorMessage } from "../../lib/errors";
import {
  disablePhoneSteps,
  enablePhoneSteps,
  isPhoneStepsEnabled,
  openHealthConnectInPlayStore,
  openHealthConnectSettings,
  syncPhoneSteps,
} from "../../lib/phoneSteps";
import { useAsyncLoad } from "../../lib/useAsyncLoad";

const isAndroid = Capacitor.getPlatform() === "android";
const SOURCE = isAndroid ? "Health Connect" : "Salud de Apple";
const PERMISSION_PATH = isAndroid ? "en Health Connect" : "en la app Salud, en los permisos de Alzo";

type Problem = "unavailable" | "denied" | null;

type Props = {
  athleteId: string;
  /** Días que se leen del teléfono, del más antiguo a hoy. */
  keys: string[];
  onSynced: () => void;
};

export default function PhoneStepsCard({ athleteId, keys, onSynced }: Props) {
  const [enabled, setEnabled] = useState(() => isPhoneStepsEnabled(athleteId));
  const sync = useAsyncLoad(
    async () => {
      const result = await syncPhoneSteps(athleteId, keys);
      if (result.status === "ok" && result.days > 0) onSynced();
      return result;
    },
    [athleteId, keys, onSynced],
    { skip: !enabled },
  );

  // Resultado de las acciones que lanza un botón (activar, desactivar, abrir otra app).
  const [acting, setActing] = useState(false);
  const [actionProblem, setActionProblem] = useState<Problem>(null);
  const [actionError, setActionError] = useState("");
  const [stopped, setStopped] = useState(false);

  const busy = acting || sync.loading;
  const syncProblem: Problem = sync.data && sync.data.status !== "ok" ? sync.data.status : null;
  const problem = actionProblem ?? syncProblem;
  const error = actionError || sync.error;
  let info = "";
  if (stopped) {
    info = `Alzo deja de leer tus pasos. Los ya guardados se conservan; el permiso se quita ${PERMISSION_PATH}.`;
  } else if (!busy && !error && sync.data?.status === "ok") {
    info = sync.data.days > 0 ? "Pasos del teléfono actualizados." : `No llegaron pasos desde ${SOURCE}. Revisa el permiso ${PERMISSION_PATH}.`;
  }

  async function run(task: () => Promise<void>) {
    setActing(true);
    setActionProblem(null);
    setActionError("");
    try {
      await task();
    } catch (cause: unknown) {
      setActionError(errorMessage(cause));
    } finally {
      setActing(false);
    }
  }

  async function enable() {
    const status = await enablePhoneSteps(athleteId);
    if (status !== "ok") {
      setActionProblem(status);
      return;
    }
    setStopped(false);
    setEnabled(true);
  }

  function disable() {
    disablePhoneSteps(athleteId);
    setEnabled(false);
    setActionProblem(null);
    setActionError("");
    setStopped(true);
  }

  return (
    <section className="surface stack compactStack">
      <div className="sectionHead">
        <h3>Pasos del teléfono</h3>
        <p>
          {`Alzo lee de ${SOURCE} el total de pasos por día de los últimos 30 días y lo guarda en tu cuenta. Si tienes coach, puede verlo. Se actualiza al abrir esta pantalla.`}
        </p>
      </div>
      {problem === "unavailable" ? (
        <div className="message error">
          {isAndroid
            ? "Health Connect no está disponible. Requiere Android 9 o superior; antes de Android 14 se instala desde Play Store."
            : "Este dispositivo no tiene la app Salud."}
        </div>
      ) : null}
      {problem === "denied" ? <div className="message error">{`Falta el permiso para leer pasos ${PERMISSION_PATH}.`}</div> : null}
      {error ? (
        <div className="message error">{`No se pudieron leer los pasos del teléfono. Puedes registrarlos a mano. (${error})`}</div>
      ) : null}
      {info ? <div className="small">{info}</div> : null}
      <div className="quickActions">
        <button
          type="button"
          className="btn primary"
          onClick={() => {
            if (!enabled) return void run(enable);
            setActionProblem(null);
            setActionError("");
            sync.reload();
          }}
          disabled={busy}
        >
          {busy ? "Leyendo..." : enabled ? "Actualizar" : "Leer pasos del teléfono"}
        </button>
        {enabled ? (
          <button type="button" className="btn" onClick={disable} disabled={busy}>
            Dejar de leer
          </button>
        ) : null}
        {isAndroid && problem === "denied" ? (
          <button type="button" className="btn" onClick={() => void run(openHealthConnectSettings)}>
            Abrir Health Connect
          </button>
        ) : null}
        {isAndroid && problem === "unavailable" ? (
          <button type="button" className="btn" onClick={() => void run(openHealthConnectInPlayStore)}>
            Ver en Play Store
          </button>
        ) : null}
      </div>
    </section>
  );
}
