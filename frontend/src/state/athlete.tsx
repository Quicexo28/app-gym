/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";

import type { AccessibleAthletesResponse, AccessibleSubject } from "../api";
import { getAccessibleAthletes } from "../api";
import { useAuth } from "./auth";
import { useViewScopes } from "./viewScopes";
import { readAthleteList, saveAthleteList, type AthleteList } from "../lib/athleteList";
import { errorMessage, isAccessDenied } from "../lib/errors";
import { loadString, removeKey, saveString } from "../lib/storage";

type AthleteContextValue = {
  ready: boolean;
  athleteId: string;
  athleteIds: string[];
  subjects: AccessibleSubject[];
  activeSubject: AccessibleSubject | null;
  selfAthleteId: string;
  canSwitch: boolean;
  error: string;
  /** La última carga falló por red o servidor: la lista es la guardada (o vacía). */
  offline: boolean;
  setAthleteId: (id: string) => void;
  refresh: () => Promise<void>;
};

const KEY = "coach_ai_active_subject_id_v1";
const AthleteContext = createContext<AthleteContextValue | null>(null);

function readStoredAthleteId(): string | null {
  const raw = loadString(KEY);
  if (!raw) return null;
  const value = raw.trim();
  return value || null;
}

function persistAthleteId(value: string | null): void {
  if (!value) {
    removeKey(KEY);
    return;
  }
  saveString(KEY, value);
}

export function AthleteProvider({ children }: { children: ReactNode }) {
  const { ready: authReady, isAuthenticated } = useAuth();
  const { ready: scopesReady, coachView } = useViewScopes();

  const [athleteId, setAthleteIdState] = useState<string>("");
  const [athleteIds, setAthleteIds] = useState<string[]>([]);
  const [subjects, setSubjects] = useState<AccessibleSubject[]>([]);
  const [selfAthleteId, setSelfAthleteId] = useState<string>("");
  const [canSwitch, setCanSwitch] = useState(false);
  const [error, setError] = useState("");
  const [offline, setOffline] = useState(false);
  const [loading, setLoading] = useState(false);

  const normalizeSubjects = useCallback((res: AccessibleAthletesResponse): AccessibleSubject[] => {
    const normalized = (res.subjects || [])
      .map((item) => ({
        id: String(item.id || "").trim(),
        label: String(item.label || "").trim(),
        kind: (item.kind === "assigned" ? "assigned" : "self") as "self" | "assigned",
      }))
      .filter((item) => item.id);
    if (normalized.length > 0) {
      return normalized;
    }

    const fallbackIds = (res.athlete_ids || []).map((value) => String(value || "").trim()).filter(Boolean);
    let fallbackAssignedIdx = 0;
    return fallbackIds.map((id, idx) => {
      const kind = idx === 0 ? "self" : "assigned";
      if (kind === "assigned") fallbackAssignedIdx += 1;
      return {
        id,
        label: kind === "self" ? "Mi perfil" : `Atleta ${fallbackAssignedIdx}`,
        kind,
      };
    });
  }, []);

  const applySelection = useCallback((nextSubjects: AccessibleSubject[], serverDefault: string | null) => {
    if (nextSubjects.length === 0) {
      setAthleteIdState("");
      persistAthleteId(null);
      return;
    }

    const ids = nextSubjects.map((item) => item.id);
    const stored = readStoredAthleteId();
    if (stored && ids.includes(stored)) {
      setAthleteIdState(stored);
      persistAthleteId(stored);
      return;
    }

    if (serverDefault && ids.includes(serverDefault)) {
      setAthleteIdState(serverDefault);
      persistAthleteId(serverDefault);
      return;
    }

    const self = nextSubjects.find((item) => item.kind === "self");
    if (self) {
      setAthleteIdState(self.id);
      persistAthleteId(self.id);
      return;
    }

    const first = ids[0];
    setAthleteIdState(first);
    persistAthleteId(first);
  }, []);

  const applyList = useCallback(
    (list: AthleteList) => {
      setSubjects(list.subjects);
      setAthleteIds(list.subjects.map((subject) => subject.id));
      setSelfAthleteId(list.subjects.find((subject) => subject.kind === "self")?.id || "");
      setCanSwitch(list.canSwitch);
      applySelection(list.subjects, list.serverDefault);
    },
    [applySelection],
  );

  const refresh = useCallback(async () => {
    if (!isAuthenticated) {
      setAthleteIds([]);
      setSubjects([]);
      setSelfAthleteId("");
      setAthleteIdState("");
      setCanSwitch(false);
      setError("");
      setOffline(false);
      setLoading(false);
      // Ya sin cuenta activa: no toca la elección guardada de la cuenta que salió (storage.ts).
      persistAthleteId(null);
      return;
    }

    setLoading(true);
    setError("");
    try {
      const res = await getAccessibleAthletes();
      const nextSubjects = normalizeSubjects(res);
      const list: AthleteList = {
        subjects: nextSubjects,
        canSwitch: Boolean(res.can_switch ?? nextSubjects.length > 1),
        serverDefault: res.active_subject_id || null,
      };
      saveAthleteList(list);
      applyList(list);
      setOffline(false);
    } catch (cause: unknown) {
      setError(errorMessage(cause));
      if (isAccessDenied(cause)) {
        // Token rechazado o sin permiso: esta cuenta ya no debe ver esos atletas.
        setAthleteIds([]);
        setSubjects([]);
        setSelfAthleteId("");
        setAthleteIdState("");
        setCanSwitch(false);
        setOffline(false);
        persistAthleteId(null);
        return;
      }
      // Sin señal o servidor caído: se sigue con la última lista y el atleta elegido, y se
      // reintenta al reconectar. Sin lista guardada se conserva al menos el atleta elegido.
      setOffline(true);
      const cached = readAthleteList();
      if (cached) {
        applyList(cached);
        return;
      }
      setAthleteIds([]);
      setSubjects([]);
      setSelfAthleteId("");
      setCanSwitch(false);
      setAthleteIdState(readStoredAthleteId() ?? "");
    } finally {
      setLoading(false);
    }
  }, [applyList, isAuthenticated, normalizeSubjects]);

  useEffect(() => {
    if (!authReady || !scopesReady) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- recarga desde la API al cambiar la sesión o la vista; limpia el estado o activa la carga.
    void refresh();
  }, [authReady, coachView, refresh, scopesReady]);

  // Si la última carga falló por red, se reintenta al volver la conexión.
  useEffect(() => {
    if (!offline) return;
    const retry = () => void refresh();
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [offline, refresh]);

  const setAthleteId = useCallback(
    (id: string) => {
      const next = id.trim();
      if (!next || !athleteIds.includes(next)) return;
      setAthleteIdState(next);
      persistAthleteId(next);
    },
    [athleteIds],
  );

  const activeSubject = useMemo(
    () => subjects.find((subject) => subject.id === athleteId) || null,
    [subjects, athleteId],
  );

  const value = useMemo<AthleteContextValue>(
    () => ({
      ready: authReady && scopesReady && !loading,
      athleteId,
      athleteIds,
      subjects,
      activeSubject,
      selfAthleteId,
      canSwitch,
      error,
      offline,
      setAthleteId,
      refresh,
    }),
    [
      activeSubject,
      athleteId,
      athleteIds,
      authReady,
      canSwitch,
      error,
      loading,
      offline,
      scopesReady,
      refresh,
      selfAthleteId,
      setAthleteId,
      subjects,
    ],
  );

  return <AthleteContext.Provider value={value}>{children}</AthleteContext.Provider>;
}

export function useAthleteAccess(): AthleteContextValue {
  const ctx = useContext(AthleteContext);
  if (!ctx) throw new Error("useAthleteAccess must be used inside AthleteProvider");
  return ctx;
}

export function useAthleteId(): [string, (id: string) => void] {
  const ctx = useAthleteAccess();
  return [ctx.athleteId, ctx.setAthleteId];
}
