import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import { sendSessionHeartbeat } from "../api";
import { useAthleteAccess } from "../state/athlete";
import { useActiveSession } from "../state/activeSession";
import { draftOutsideAthleteList } from "../lib/session/activeDraft";
import { formatTimer } from "../lib/session/sessionTimer";
import { useConfirm } from "../lib/useConfirm";

const TICK_MS = 1_000;
const HEARTBEAT_MS = 60_000;

function findFirstPendingSet(
  exercises: Array<{
    name: string;
    sets: Array<{ completed: boolean }>;
  }>,
): { exerciseName: string; exerciseIndex: number; setIndex: number } | null {
  for (const [exerciseIndex, exercise] of exercises.entries()) {
    for (const [setIndex, set] of exercise.sets.entries()) {
      if (!set.completed) {
        return {
          exerciseName: exercise.name,
          exerciseIndex,
          setIndex,
        };
      }
    }
  }
  return null;
}

export default function ActiveSessionBar() {
  const { draft, completeFirstPendingSet, clearDraft } = useActiveSession();
  const { athleteId, athleteIds, ready: athleteReady, offline, setAthleteId } = useAthleteAccess();
  const { confirm, dialog } = useConfirm();
  const location = useLocation();
  const nav = useNavigate();
  const [nowMs, setNowMs] = useState(() => Date.now());

  const visible = Boolean(draft && draft.step === "capture_session" && location.pathname !== "/session/new");
  // Atleta fuera de la lista: "Volver a sesión" no puede abrirla, así que se ofrece descartarla.
  const outsideList = draftOutsideAthleteList(draft, athleteIds, athleteReady && !offline);
  const currentPending = useMemo(
    () => findFirstPendingSet(draft?.routineExercises || []),
    [draft?.routineExercises],
  );
  const restRemainingSec = !draft?.restTimer ? 0 : Math.max(0, Math.ceil((draft.restTimer.ends_at_ms - nowMs) / 1_000));
  const restProgressPct =
    !draft?.restTimer || draft.restTimer.duration_seconds <= 0
      ? 0
      : Math.min(
          100,
          Math.round((Math.max(0, nowMs - draft.restTimer.started_at_ms) / (draft.restTimer.duration_seconds * 1_000)) * 100),
        );

  useEffect(() => {
    if (!visible) return;
    const syncNow = () => setNowMs(Date.now());
    const initialTimeoutId = window.setTimeout(syncNow, 0);
    const intervalId = window.setInterval(syncNow, TICK_MS);
    return () => {
      window.clearTimeout(initialTimeoutId);
      window.clearInterval(intervalId);
    };
  }, [visible]);

  // Única senal server-side de "quien esta entrenando ahora" para el filtro
  // de Home coach - la sesión en si vive solo en localStorage hasta guardarse.
  useEffect(() => {
    if (!visible || !draft?.athleteId) return;
    const ping = () => {
      void sendSessionHeartbeat({
        athlete_id: draft.athleteId,
        routine_id: draft.routineId || null,
        routine_name: draft.routineName || null,
      }).catch(() => {});
    };
    ping();
    const intervalId = window.setInterval(ping, HEARTBEAT_MS);
    return () => window.clearInterval(intervalId);
  }, [visible, draft?.athleteId, draft?.routineId, draft?.routineName]);

  if (!visible || !draft) return null;
  const session = draft;

  const exerciseLabel = currentPending
    ? `${currentPending.exerciseName} - Set ${currentPending.setIndex + 1}`
    : "Todos los sets marcados";
  const restLabel = session.restTimer
    ? restRemainingSec > 0
      ? "Descanso en curso"
      : "Descanso listo"
    : "Sin descanso activo";

  function backToSession() {
    if (session.athleteId && session.athleteId !== athleteId) {
      setAthleteId(session.athleteId);
    }
    nav("/session/new");
  }

  async function discardSession() {
    const accepted = await confirm({
      title: "Descartar sesión",
      message:
        "Esta sesión es de un atleta que no está en tu lista actual: perdiste el acceso o la vista coach está apagada. Si la descartas, se pierden sus series.",
      confirmLabel: "Descartar",
      cancelLabel: "Conservar",
    });
    if (accepted) clearDraft();
  }

  return (
    <>
      {dialog}
      <section className="activeSessionBar" aria-live="polite">
        <div className="activeSessionMain">
          <div className="activeSessionHead">
            <strong>{`Sesión activa${session.routineName ? `: ${session.routineName}` : ""}`}</strong>
            <span className="chip">{currentPending ? "Pendiente" : "Completada"}</span>
          </div>
          <div className="small">{`Actual: ${exerciseLabel}`}</div>
          <div className="activeSessionRestRow">
            <span className="chip">{restLabel}</span>
            {session.restTimer ? <span className="small">{`${session.restTimer.exercise_name} - Set ${session.restTimer.set_index + 1}`}</span> : null}
          </div>
          {session.restTimer ? (
            <div className="activeSessionTrack" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={restProgressPct}>
              <div className="activeSessionFill" style={{ width: `${restProgressPct}%` }} />
            </div>
          ) : null}
        </div>
        <div className="activeSessionActions">
          <div className="activeSessionTimerBig" aria-live="polite">
            {session.restTimer ? formatTimer(restRemainingSec) : "--:--"}
          </div>
          <div className="activeSessionButtonGroup">
            <button
              className="btn iconBtn setCompleteBtn activeSessionCheckBtn"
              type="button"
              onClick={completeFirstPendingSet}
              disabled={!currentPending}
              aria-label="Marcar set pendiente como completado"
              title="Marcar set pendiente como completado"
            >
              <svg className="iconGlyph" viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="12" cy="12" r="9" />
                <path d="M8.5 12.2L10.8 14.5L15.6 9.7" />
              </svg>
            </button>
            {outsideList ? (
              <button className="btn trashBtn" type="button" onClick={() => void discardSession()}>
                Descartar
              </button>
            ) : (
              <button className="btn primary" type="button" onClick={backToSession}>
                Volver a sesión
              </button>
            )}
          </div>
        </div>
      </section>
    </>
  );
}
