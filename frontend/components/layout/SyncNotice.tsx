"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { useAuth } from "@/components/auth/AuthContext";
import { getTask } from "@/lib/api";
import { syncWarning } from "@/lib/syncWarning";
import { TaskPoller } from "@/lib/taskPoller";
import type { TaskResponse } from "@/lib/types";

type SyncTask = Pick<TaskResponse, "id" | "status" | "result">;
const SyncContext = createContext<(task: SyncTask) => void>(() => {});
export const useSyncNotice = () => useContext(SyncContext);

function Popup({ task, close }: { task: SyncTask; close: () => void }) {
  const count = task.result?.total_new;
  const warning = syncWarning(task.result?.runs);
  const failed = task.status === "failed" || warning?.startsWith("Sync failed");
  const title = failed ? "Sync failed" : warning ? "Partial sync" : "Sync complete";
  const message = task.status === "failed" ? "Check the dashboard for details."
    : failed ? "No sources finished successfully."
    : typeof count !== "number" ? "Your job list is up to date."
    : count === 0 ? "No new jobs this time."
    : `${count} new job${count === 1 ? "" : "s"} found.`;

  useEffect(() => {
    // Keep the message available if the browser tab is in the background.
    let timer: ReturnType<typeof setTimeout>;
    function schedule() {
      clearTimeout(timer);
      if (!document.hidden) timer = setTimeout(close, 8000);
    }
    schedule();
    document.addEventListener("visibilitychange", schedule);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [close]);

  return (
    <div className="sync-popup" data-warning={!!warning || failed}>
      <span aria-hidden="true">{warning || failed ? "!" : "\u2713"}</span>
      <div role="status" aria-atomic="true">
        <strong>{title}</strong>
        <p>{message}</p>
      </div>
      <button type="button" aria-label="Dismiss sync notification" onClick={close}>&times;</button>
    </div>
  );
}

export function SyncNoticeProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const pathname = usePathname();
  const storageKey = user ? `job-sync:${user.id}` : null;
  const [notice, setNotice] = useState<SyncTask | null>(null);
  const pending = useRef<string | null>(null);

  useEffect(() => {
    pending.current = null;
    setNotice(null);
  }, [storageKey]);

  const close = useCallback(() => setNotice(null), []);

  const observe = useCallback((task: SyncTask) => {
    if (!storageKey) return;
    if (task.status === "queued" || task.status === "running") {
      pending.current = task.id;
      setNotice(null);
      try { sessionStorage.setItem(storageKey, task.id); } catch { /* Use memory. */ }
      return;
    }

    // Ignore old results on ordinary page loads. Consume each tracked task once.
    let id = pending.current;
    try {
      id = sessionStorage.getItem(storageKey) ?? id;
      if (id === task.id) sessionStorage.removeItem(storageKey);
    } catch { /* Use memory. */ }
    if (id !== task.id) return;
    pending.current = null;
    if (task.status !== "cancelled") setNotice(task);
  }, [storageKey]);

  useEffect(() => {
    if (!storageKey) return;
    // The dashboard already polls for progress. Other routes only need to
    // track a sync that this tab actually started or observed in progress.
    if (pathname === "/dashboard" || notice) return;
    let id = pending.current;
    try { id = sessionStorage.getItem(storageKey) ?? id; } catch { /* Use memory. */ }
    if (!id) return;
    const taskId = id;
    pending.current = taskId;
    const poller = new TaskPoller(getTask, {
      onSuccess: observe,
      onError: () => observe({ id: taskId, status: "failed", result: null }),
      onCancelled: observe,
    }, { intervalMs: 4000, timeoutMs: 15 * 60_000 });
    poller.start(taskId);
    return () => poller.stop();
  }, [pathname, storageKey, notice, observe]);

  return (
    <SyncContext.Provider value={observe}>
      {children}
      {notice && <Popup key={notice.id} task={notice} close={close} />}
    </SyncContext.Provider>
  );
}
