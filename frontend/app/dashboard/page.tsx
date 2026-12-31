"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import "@fontsource-variable/bricolage-grotesque/index.css";
import "@fontsource-variable/instrument-sans/index.css";
import "./trail.css";
import { Match, Sidebar, Terrain, Icon } from "./Trail";
import Link from "next/link";
import { ToastContainer, useToast } from "@/components/ui/Toast";
import { useAuth } from "@/components/auth/AuthContext";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import {
  getResume,
  getScraperStatus,
  getDashboardStats,
  getScoringStatus,
  enqueueScraper,
  getTask,
  ApiClientError,
} from "@/lib/api";
import { TaskPoller } from "@/lib/taskPoller";
import { syncWarning } from "@/lib/syncWarning";
import type { ScraperRun, DashboardStats, JobStatus } from "@/lib/types";

// ── Types ──────────────────────────────────────────────────────────────────────

interface DashStats {
  hasResume: boolean | null;
  sources: ScraperRun[];
  lastSync: string | null;
  warning: string | null;
}

const SCORING_POLL_INTERVAL_MS = 2_000;
const SCORING_POLL_TIMEOUT_MS = 90_000;
const TASK_POLL_INTERVAL_MS = 2_000;
const TASK_POLL_TIMEOUT_MS = 15 * 60_000;

// ── Helpers ────────────────────────────────────────────────────────────────────

function formatRelative(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function getTimeOfDayGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

async function fetchStats(): Promise<DashStats> {
  const [resumeResult, scraperResult] = await Promise.allSettled([
    getResume(),
    getScraperStatus(),
  ]);

  const hasResume =
    resumeResult.status === "fulfilled" ? resumeResult.value !== null : null;
  const sources = scraperResult.status === "fulfilled" ? scraperResult.value : [];
  const lastSync = sources.map(run => run.completed_at).filter(Boolean).sort().at(-1) ?? null;

  const warning = scraperResult.status === "fulfilled"
    ? syncWarning(scraperResult.value)
    : null;
  return { hasResume, lastSync, warning, sources };
}

// ── Page Component ─────────────────────────────────────────────────────────────

export default function DashboardPage() {
  const { user } = useAuth();
  const { toasts, addToast, dismiss } = useToast();

  const [stats, setStats] = useState<DashStats>({
    hasResume: null,
    sources: [],
    lastSync: null,
    warning: null,
  });
  const [dashStats, setDashStats] = useState<DashboardStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncStatus, setSyncStatus] = useState("Requesting sync…");
  const [error, setError] = useState<string | null>(null);

  const [scoring, setScoring] = useState<{
    total: number;
    scored: number;
    failed: number;
  } | null>(null);

  // Polling refs
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pollTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pollTokenRef = useRef(0);
  const taskPollerRef = useRef<TaskPoller | null>(null);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (pollTimeoutRef.current) {
      clearTimeout(pollTimeoutRef.current);
      pollTimeoutRef.current = null;
    }
  }, []);

  const loadStats = useCallback(async (): Promise<{
    hasResume: boolean | null;
  }> => {
    setLoading(true);
    setError(null);
    let hasResume: boolean | null = null;
    try {
      const [s, d] = await Promise.allSettled([
        fetchStats(),
        getDashboardStats(),
      ]);
      if (s.status === "fulfilled") {
        setStats(s.value);
        hasResume = s.value.hasResume;
      }
      if (d.status === "fulfilled") {
        setDashStats(d.value);
      } else if (d.reason) {
        setError(d.reason instanceof ApiClientError ? d.reason.message : "Failed to load dashboard statistics.");
      }
    } catch {
      setError("An unexpected error occurred while loading dashboard data.");
    } finally {
      setLoading(false);
    }
    return { hasResume };
  }, []);

  useEffect(() => {
    loadStats();
  }, [loadStats]);

  useEffect(() => {
    return () => {
      stopPolling();
      if (taskPollerRef.current) {
        taskPollerRef.current.stop();
      }
    };
  }, [stopPolling]);

  const startScoringPoll = useCallback(
    (runId: string, total: number) => {
      stopPolling();
      const token = ++pollTokenRef.current;
      setScoring({ total, scored: 0, failed: 0 });

      const finish = async (message: string, kind: "success" | "info") => {
        if (pollTokenRef.current !== token) return;
        stopPolling();
        setScoring(null);
        addToast(message, kind);
        await loadStats();
      };

      const check = async () => {
        if (pollTokenRef.current !== token) return;
        try {
          const s = await getScoringStatus(runId);
          if (pollTokenRef.current !== token) return;

          setScoring({
            total: s.total,
            scored: s.scored,
            failed: s.failed,
          });

          if (s.status === "failed") {
            await finish(
              s.error_message || `Scoring batch failed (${s.failed} errors).`,
              "info",
            );
          } else if (s.status === "completed") {
            const noun = s.scored === 1 ? "job" : "jobs";
            await finish(
              `Scored ${s.scored} of ${s.total} ${noun} against your resume.`,
              "success",
            );
          } else if (s.failed > 0 && s.pending === 0) {
            await finish(
              `Scoring stopped (${s.failed} errors, ${s.scored} scored).`,
              "info",
            );
          }
        } catch {
          // Transient poll read failure — retry next tick
        }
      };

      pollTimerRef.current = setInterval(check, SCORING_POLL_INTERVAL_MS);

      pollTimeoutRef.current = setTimeout(async () => {
        if (pollTokenRef.current !== token) return;
        try {
          const s = await getScoringStatus(runId);
          const scored = s.scored;
          const totalJobs = s.total;
          await finish(
            `Scored ${scored} of ${totalJobs} jobs before poll timeout.`,
            "info",
          );
        } catch {
          await finish("Scoring is taking longer than expected.", "info");
        }
      }, SCORING_POLL_TIMEOUT_MS);

      check();
    },
    [stopPolling, addToast, loadStats],
  );

  // Keep callback references fresh for background poller without recreating poller
  const callbacksRef = useRef({
    addToast,
    loadStats,
    startScoringPoll,
    setSyncing,
  });
  callbacksRef.current = {
    addToast,
    loadStats,
    startScoringPoll,
    setSyncing,
  };

  async function handleSync() {
    if (syncing || scoring) return;
    setSyncing(true);
    setSyncStatus("Requesting sync…");
    try {
      const task = await enqueueScraper();
      setSyncStatus("Sync queued…");

      if (!taskPollerRef.current) {
        taskPollerRef.current = new TaskPoller(
          getTask,
          () => ({
            onProgress: (task) => setSyncStatus(
              task.status === "running" ? "Sync running…" : "Sync queued…",
            ),
            onSuccess: async (completedTask) => {
              callbacksRef.current.setSyncing(false);

              let totalNew: number | null = null;
              let scoringRunId: string | null = null;
              let newJobIdsCount = 0;

              if (completedTask.result && typeof completedTask.result === "object") {
                if (typeof completedTask.result.total_new === "number") {
                  totalNew = completedTask.result.total_new;
                }
                if (
                  typeof completedTask.result.scoring_run_id === "string" &&
                  completedTask.result.scoring_run_id
                ) {
                  scoringRunId = completedTask.result.scoring_run_id;
                }
                if (Array.isArray(completedTask.result.new_job_ids)) {
                  newJobIdsCount = completedTask.result.new_job_ids.length;
                }
              }

              const runs = completedTask.result?.runs;
              const warning = syncWarning(runs);
              if (warning) {
                setStats(previous => ({ ...previous, warning }));
              } else if (totalNew !== null) {
                callbacksRef.current.addToast(
                  `Sync complete — ${totalNew} new job${totalNew !== 1 ? "s" : ""} found.`,
                  "success",
                );
              } else {
                callbacksRef.current.addToast("Sync complete. Dashboard updated.", "success");
              }

              const { hasResume } = await callbacksRef.current.loadStats();

              if (scoringRunId && hasResume && (totalNew === null || totalNew > 0)) {
                callbacksRef.current.startScoringPoll(
                  scoringRunId,
                  newJobIdsCount || totalNew || 1,
                );
              }
            },
            onError: async (errorMessage) => {
              callbacksRef.current.setSyncing(false);
              callbacksRef.current.addToast(
                errorMessage || "Background sync task failed.",
                "error",
              );
              await callbacksRef.current.loadStats();
            },
            onCancelled: async () => {
              callbacksRef.current.setSyncing(false);
              callbacksRef.current.addToast(
                "Background sync task was cancelled.",
                "info",
              );
              await callbacksRef.current.loadStats();
            },
            onTimeout: async () => {
              callbacksRef.current.setSyncing(false);
              callbacksRef.current.addToast(
                "Stopped checking after 15 minutes. The sync may still be queued or running.",
                "info",
              );
              await callbacksRef.current.loadStats();
            },
          }),
          {
            intervalMs: TASK_POLL_INTERVAL_MS,
            timeoutMs: TASK_POLL_TIMEOUT_MS,
          },
        );
      }

      taskPollerRef.current.start(task.id);
    } catch (err) {
      const msg = err instanceof ApiClientError ? err.message : "Sync failed.";
      addToast(msg, "error");
      setSyncing(false);
    }
  }

  // Confirmed status update handler
  const handleStatusChanged = useCallback((jobId: string, newStatus: JobStatus) => {
    setDashStats((prev) => {
      if (!prev) return prev;
      const old = prev.top_matches.find(item => item.id === jobId)?.status;
      const counts = { ...prev.stage_counts };
      if (old && old !== newStatus) {
        if (counts[old] != null) counts[old]--;
        counts[newStatus] = (counts[newStatus] ?? 0) + 1;
      }
      return {
        ...prev,
        stage_counts: counts,
        applications_submitted: counts.applied ?? prev.applications_submitted,
        top_matches: prev.top_matches.map((item) =>
          item.id === jobId ? { ...item, status: newStatus } : item,
        ),
      };
    });
    addToast(`Job status updated to ${newStatus}.`, "success");
  }, [addToast]);

  const greetingName = user?.name ? user.name.split(" ")[0] : user?.email ? user.email.split("@")[0] : "there";
  const greeting = `${getTimeOfDayGreeting()}, ${greetingName}.`;

  return (
    <ProtectedRoute>
      <div className="trail">
        <section className="summit">
          <Terrain />
          <div>
            <h1>{greeting}</h1>
            {dashStats && <p><b>{dashStats.total_jobs}</b> listings · <b>{dashStats.scored_jobs}</b> scored</p>}
          </div>
          <div className="sync">
            <button className="apply" onClick={handleSync} disabled={syncing || !!scoring}>
              <Icon name="sync"/>
              {syncing ? syncStatus : scoring ? `Scoring ${scoring.scored + scoring.failed}/${scoring.total}…` : "Sync jobs"}
            </button>
            <span aria-live="polite">{stats.lastSync ? `Last sync: ${formatRelative(stats.lastSync)}` : loading ? "Checking sources…" : "No recent sync"}</span>
          </div>
        </section>
        <div className="sources">
          {stats.sources.map(run => <span key={run.source} className={run.error ? "failed" : run.jobs_found ? "found" : ""}>
            {run.source === "yc_jobs" ? "YC Jobs" : "RemoteOK"} · {run.error ? "Failed" : `${run.jobs_found} found · ${run.jobs_new} new`}
          </span>)}
        </div>
        {stats.warning && !syncing && <p role="alert">{stats.warning}</p>}
        <div className="columns-trail">
          <section aria-busy={loading}>
            <div className="matches-heading">
              <h2>Top matches</h2>
              <Link href="/jobs?scored=true">All scored jobs <Icon name="arrow"/></Link>
            </div>
            {error ? <div className="trail-card notice" role="alert">{error} <button onClick={loadStats}>Retry dashboard</button></div>
              : loading || !dashStats ? <div className="trail-card notice" role="status">Loading your matches…</div>
              : dashStats.top_matches.length ? (
                <ol>{dashStats.top_matches.map(item =>
                  <Match key={item.id} item={item} changed={handleStatusChanged} />
                )}</ol>
              ) : <div className="trail-card notice">
                {stats.hasResume === false ? <Link href="/resume">Upload your resume to see ranked matches →</Link>
                  : !dashStats.total_jobs ? "Click Sync jobs above to find your first listings."
                  : <Link href="/jobs">No matches scored yet. Open Jobs to score a listing →</Link>}
              </div>}
          </section>
          {dashStats && <Sidebar stats={dashStats} resume={stats.hasResume}/>}
        </div>
      </div>
      <ToastContainer toasts={toasts} onDismiss={dismiss} />
    </ProtectedRoute>
  );
}
