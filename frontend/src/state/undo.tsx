/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";

import { useAuth } from "./auth";

const DEFAULT_TIMEOUT_MS = 7000;

export type UndoRegistration = {
  message: string;
  actionLabel?: string;
  timeoutMs?: number;
  onUndo: () => void | Promise<void>;
};

type UndoQueueItem = {
  id: string;
  account: string | null;
  message: string;
  actionLabel: string;
  timeoutMs: number;
  onUndo: () => void | Promise<void>;
};

type UndoContextValue = {
  current: UndoQueueItem | null;
  pending: boolean;
  queueSize: number;
  registerUndo: (registration: UndoRegistration) => void;
  undoCurrent: () => Promise<void>;
  dismissCurrent: () => void;
  clearQueue: () => void;
};

const UndoContext = createContext<UndoContextValue | null>(null);

function normalizeTimeout(timeoutMs: number | undefined): number {
  if (typeof timeoutMs !== "number" || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return DEFAULT_TIMEOUT_MS;
  }
  return Math.floor(timeoutMs);
}

/** Los deshacer de una cuenta: otra cuenta del mismo equipo no los ve ni los ejecuta. */
export function undoItemsFor<T extends { account: string | null }>(items: T[], account: string | null): T[] {
  return items.filter((item) => item.account === account);
}

export function UndoProvider({ children }: { children: ReactNode }) {
  const account = useAuth().user?.id ?? null;
  const [allItems, setQueue] = useState<UndoQueueItem[]>([]);
  const queue = useMemo(() => undoItemsFor(allItems, account), [allItems, account]);
  // Al cambiar de cuenta se quitan los de la anterior: horas después restaurarían una copia vieja.
  const [seenAccount, setSeenAccount] = useState(account);
  if (account !== seenAccount) {
    setSeenAccount(account);
    setQueue((prev) => undoItemsFor(prev, account));
  }
  const [pending, setPending] = useState(false);
  const nextIdRef = useRef(1);

  const current = queue[0] || null;
  const queueSize = queue.length;

  const registerUndo = useCallback((registration: UndoRegistration) => {
    const message = registration.message.trim();
    if (!message) return;

    const id = String(nextIdRef.current++);
    const nextItem: UndoQueueItem = {
      id,
      // La de quien registra: un borrado que termina tras cambiar de cuenta sigue siendo suyo.
      account,
      message,
      actionLabel: registration.actionLabel?.trim() || "Deshacer",
      timeoutMs: normalizeTimeout(registration.timeoutMs),
      onUndo: registration.onUndo,
    };
    setQueue((prev) => [...prev, nextItem]);
  }, [account]);

  const removeItem = useCallback((id: string) => {
    setQueue((prev) => prev.filter((entry) => entry.id !== id));
  }, []);

  const dismissCurrent = useCallback(() => {
    if (pending || !current) return;
    removeItem(current.id);
  }, [current, pending, removeItem]);

  const clearQueue = useCallback(() => {
    if (pending) return;
    setQueue((prev) => prev.filter((entry) => entry.account !== account));
  }, [account, pending]);

  const undoCurrent = useCallback(async () => {
    const item = current;
    if (!item || pending) return;

    setPending(true);
    try {
      await item.onUndo();
      removeItem(item.id);
    } catch (cause) {
      // The caller may retry while this item remains active in the queue.
      console.error("Undo action failed", cause);
    } finally {
      setPending(false);
    }
  }, [current, pending, removeItem]);

  useEffect(() => {
    if (!current || pending) return;

    const timer = window.setTimeout(() => removeItem(current.id), current.timeoutMs);

    return () => window.clearTimeout(timer);
  }, [current, pending, removeItem]);

  const value = useMemo<UndoContextValue>(
    () => ({
      current,
      pending,
      queueSize,
      registerUndo,
      undoCurrent,
      dismissCurrent,
      clearQueue,
    }),
    [clearQueue, current, dismissCurrent, pending, queueSize, registerUndo, undoCurrent],
  );

  return <UndoContext.Provider value={value}>{children}</UndoContext.Provider>;
}

export function useUndo(): UndoContextValue {
  const ctx = useContext(UndoContext);
  if (!ctx) {
    throw new Error("useUndo must be used inside UndoProvider");
  }
  return ctx;
}
