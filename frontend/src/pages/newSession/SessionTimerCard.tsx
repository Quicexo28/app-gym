import { useLayoutEffect, useState, type ReactNode } from "react";

import { formatTimer } from "../../lib/session/sessionTimer";
import type { SessionTimerState } from "../../lib/session/types";

type SessionTimerCardProps = {
  sessionTimer: SessionTimerState;
  elapsedSec: number;
  running: boolean;
  completed: boolean;
  started: boolean;
  onPause: () => void;
  onResume: () => void;
  /** Aviso de descanso: viaja anclado arriba para no tapar las series que faltan. */
  children?: ReactNode;
};

// Barra compacta: se queda en su sitio al inicio y se ancla arriba al bajar (position: sticky).
export default function SessionTimerCard({ elapsedSec, running, completed, started, onPause, onResume, children }: SessionTimerCardProps) {
  const timerStatus = running ? "En curso" : completed ? "Completada" : started ? "Pausada" : "Sin iniciar";
  // La barra superior cambia de alto (vista coach, escritorio): se mide para anclar justo debajo.
  const [anchorTop, setAnchorTop] = useState<number>();
  useLayoutEffect(() => {
    const header = document.querySelector<HTMLElement>(".topbar2");
    if (!header) return;
    const observer = new ResizeObserver(() => setAnchorTop(header.offsetHeight));
    observer.observe(header);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="sessionTimerBar" style={{ top: anchorTop }}>
      <div className="sessionTimerRow" role="timer" aria-label="Temporizador de sesión">
        <span className="sessionTimerValue">{formatTimer(elapsedSec)}</span>
        <span className="small">{timerStatus}</span>
        {completed ? null : (
          <button className="btn sessionTimerBtn" type="button" onClick={running ? onPause : onResume}>
            {running ? "Pausar" : "Reanudar"}
          </button>
        )}
      </div>
      {children}
    </div>
  );
}
