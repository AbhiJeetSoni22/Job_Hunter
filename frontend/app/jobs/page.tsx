"use client";

import { Suspense, useRef, useState, useEffect, useCallback, useTransition } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { PageHeader } from "@/components/ui/PageHeader";
import { JobList } from "@/components/jobs/JobList";
import { Button } from "@/components/ui/Button";
import { ErrorState } from "@/components/ui/ErrorState";
import { JobCardSkeleton } from "@/components/ui/Skeleton";
import { ToastContainer, useToast } from "@/components/ui/Toast";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { getJobs, getResume, bulkScoreJobs, getScoringStatus, ApiClientError } from "@/lib/api";
import type {
  JobListItem,
  JobListParams,
  JobStatus,
  JobSource,
  SortBy,
} from "@/lib/types";

// ── Filter state ───────────────────────────────────────────────────────────────

interface Filters {
  eligibility: "" | "match" | "review" | "unknown";
  search: string;
  status: JobStatus | "";
  source: JobSource | "";
  scored: "" | "true" | "false";
  sort_by: SortBy;
  order: "asc" | "desc";
  page: number;
}

const DEFAULT_FILTERS: Filters = {
  eligibility: "",
  search: "",
  status: "",
  source: "",
  scored: "",
  sort_by: "created_at",
  order: "desc",
  page: 1,
};

const PAGE_SIZE = 20;

// ── Select helper ──────────────────────────────────────────────────────────────

function FilterSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <label
      className="flex flex-col gap-1 w-full"
      style={{ fontSize: "0.72rem", color: "var(--color-muted)", textTransform: "uppercase", letterSpacing: "0.05em", fontWeight: 600 }}
    >
      <span>{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        style={{
          background: "var(--color-bg)",
          border: "1px solid var(--color-border)",
          borderRadius: "0.375rem",
          color: "var(--color-text)",
          padding: "0.45rem 0.6rem",
          fontSize: "0.8125rem",
          cursor: "pointer",
        }}
        className="w-full focus:outline-none focus:border-[var(--color-gold)] transition-colors"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

// ── Page ───────────────────────────────────────────────────────────────────────

export default function JobsPage() {
  return (
    <ProtectedRoute>
      <Suspense fallback={<JobCardSkeleton />}>
        <JobsCatalog />
      </Suspense>
    </ProtectedRoute>
  );
}

function JobsCatalog() {
  const params = useSearchParams();
  return <JobResults key={params.toString()} params={params} />;
}

function JobResults({ params }: { params: ReturnType<typeof useSearchParams> }) {
  const [filters, setFilters] = useState<Filters>(() => {
    const next = { ...DEFAULT_FILTERS };
    const check = params.get("eligibility");
    if (check === "match" || check === "review" || check === "unknown") next.eligibility = check;
    const status = params.get("status");
    if (status && ["saved", "applied", "interview", "offer", "rejected"].includes(status)) {
      next.status = status as JobStatus;
    }
    const scored = params.get("scored");
    if (scored === "true" || scored === "false") next.scored = scored;
    const source = params.get("source");
    if (source === "yc_jobs" || source === "remoteok") next.source = source;
    return next;
  });
  const [term, setTerm] = useState("");
  const request = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setFilters(prev => prev.search === term.trim() ? prev : { ...prev, search: term.trim(), page: 1 });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [term]);
  const [jobs, setJobs] = useState<JobListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [hasCountry, setHasCountry] = useState<boolean | undefined>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const { toasts, addToast, dismiss } = useToast();
  const [hasResume, setHasResume] = useState<boolean | null>(null);

  useEffect(() => {
    getResume()
      .then((r) => setHasResume(r !== null))
      .catch(() => setHasResume(null));
  }, []);

  const load = useCallback(async (f: Filters) => {
    const token = ++request.current;
    setLoading(true);
    setError(null);
    try {
      const params: JobListParams = {
        page: f.page,
        page_size: PAGE_SIZE,
        sort_by: f.sort_by,
        order: f.order,
      };
      if (f.search) params.search = f.search;
      if (f.eligibility) params.eligibility = f.eligibility;
      if (f.status) params.status = f.status as JobStatus;
      if (f.source) params.source = f.source as JobSource;
      if (f.scored !== "") params.scored = f.scored === "true";

      const result = await getJobs(params);
      if (token !== request.current) return;
      setJobs(result.jobs);
      setTotal(result.total);
      setHasCountry(result.has_work_country);
    } catch (err) {
      if (token !== request.current) return;
      setError(
        err instanceof ApiClientError ? err.message : "Failed to load jobs.",
      );
    } finally {
      if (token === request.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(filters);
  }, [filters, load]);

  function update(patch: Partial<Filters>) {
    startTransition(() => {
      setFilters((prev) => ({ ...prev, ...patch, page: patch.page ?? 1 }));
    });
  }

  const [bulkScoring, setBulkScoring] = useState(false);

  async function handleBulkScore() {
    if (bulkScoring) return;
    setBulkScoring(true);
    try {
      const res = await bulkScoreJobs({ include_stale: true, limit: 50 });
      if (!res.scoring_run_id || res.total_eligible === 0) {
        addToast(res.message, "info");
        setBulkScoring(false);
        return;
      }

      addToast(`Scoring ${res.total_eligible} jobs in background…`, "info");

      // Poll scoring progress until terminal
      const runId = res.scoring_run_id;
      const pollInterval = setInterval(async () => {
        try {
          const status = await getScoringStatus(runId);
          if (status.status === "completed" || status.status === "failed") {
            clearInterval(pollInterval);
            setBulkScoring(false);
            if (status.status === "completed") {
              addToast(`Scored ${status.scored} of ${status.total} jobs against your resume.`, "success");
            } else {
              addToast(status.error_message || "Scoring run failed.", "error");
            }
            load(filters);
          }
        } catch {
          // ignore transient poll error
        }
      }, 2000);
    } catch (err) {
      setBulkScoring(false);
      addToast(
        err instanceof ApiClientError ? err.message : "Failed to trigger bulk scoring.",
        "error",
      );
    }
  }

  function handleStatusChanged(jobId: string, newStatus: JobStatus) {
    setJobs((prev) => {
      if (filters.status && filters.status !== newStatus) {
        setTotal((t) => Math.max(0, t - 1));
        return prev.filter((j) => j.id !== jobId);
      }
      return prev.map((j) =>
        j.id === jobId ? { ...j, status: newStatus } : j,
      );
    });
    addToast(`Status updated to "${newStatus}".`, "success");
  }

  function handleStatusError(message: string) {
    addToast(message, "error");
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="jh-jobs">
        <PageHeader
        title="Jobs"
        subtitle={
          loading
            ? "Loading listings…"
            : `${total} ${total === 1 ? "listing" : "listings"} found`
        }
        action={
          hasResume ? (
            <Button
              variant="secondary"
              size="sm"
              loading={bulkScoring}
              disabled={bulkScoring}
              onClick={handleBulkScore}
              title="Score all unscored and stale jobs against your active resume"
            >
              {bulkScoring ? "Scoring…" : "✦ Bulk score"}
            </Button>
          ) : undefined
        }
      />

      {/* ── Resume-required banner ──────────────────────────────────── */}
      {hasResume === false && (
        <div
          className="mb-5 px-4 py-3 rounded-lg text-xs sm:text-sm flex flex-col sm:flex-row sm:items-center justify-between gap-2"
          style={{
            background: "var(--color-gold-subtle)",
            border: "1px solid var(--color-gold-border)",
            color: "var(--color-text)",
          }}
        >
          <span>Upload your resume to calculate personalized AI match scores for all jobs.</span>
          <Link
            href="/resume"
            style={{ color: "var(--color-gold)", fontWeight: 600 }}
            className="hover:underline flex-shrink-0"
          >
            Upload Resume →
          </Link>
        </div>
      )}

      {/* ── Filter bar ───────────────────────────────────────────────── */}
      <div
        className="jh-panel jh-filters grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 mb-5 p-4 items-end"
        style={{
          background: "var(--color-surface)",
          border: "1px solid var(--color-border)",
        }}
      >
        <label className="jh-search col-span-full sm:col-span-2 lg:col-span-4">
          <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="10" cy="10" r="7"/><path d="M15 15L21 21"/></svg>
          <input type="search" value={term} onChange={e => setTerm(e.target.value)}
            maxLength={150} aria-label="Search jobs" placeholder="Search roles, companies or locations" />
        </label>
        {hasCountry === false && !filters.eligibility ? (
          <Link href="/profile" className="jh-profile-link sm:col-span-1 lg:col-span-2 self-center">
            Add a work country to filter by location →
          </Link>
        ) : (
        <FilterSelect
          label="Remote location"
          value={filters.eligibility}
          onChange={v => update({ eligibility: v as Filters["eligibility"] })}
          options={[
            { value: "", label: "All locations" },
            { value: "match", label: "Location matches" },
            { value: "review", label: "Check location" },
            { value: "unknown", label: "Location unclear" },
          ]}
        />
        )}
        {hasCountry !== false && <Link className="jh-profile-link self-center" href="/profile">Edit profile →</Link>}
        {hasCountry === false && filters.eligibility && (
          <Link className="jh-profile-link self-center" href="/profile">Set up profile →</Link>
        )}
        <FilterSelect
          label="Status"
          value={filters.status}
          onChange={(v) => update({ status: v as Filters["status"] })}
          options={[
            { value: "", label: "All statuses" },
            { value: "saved", label: "Saved" },
            { value: "applied", label: "Applied" },
            { value: "interview", label: "Interview" },
            { value: "offer", label: "Offer" },
            { value: "rejected", label: "Rejected" },
          ]}
        />
        <FilterSelect
          label="Source"
          value={filters.source}
          onChange={(v) => update({ source: v as Filters["source"] })}
          options={[
            { value: "", label: "All sources" },
            { value: "remoteok", label: "RemoteOK" },
            { value: "yc_jobs", label: "YC Jobs" },
          ]}
        />
        <FilterSelect
          label="Scored"
          value={filters.scored}
          onChange={(v) => update({ scored: v as Filters["scored"] })}
          options={[
            { value: "", label: "All" },
            { value: "true", label: "Scored" },
            { value: "false", label: "Unscored" },
          ]}
        />
        <FilterSelect
          label="Sort by"
          value={filters.sort_by}
          onChange={(v) => update({ sort_by: v as SortBy })}
          options={[
            { value: "created_at", label: "Date added" },
            { value: "posted_at", label: "Posted date" },
            { value: "match_score", label: "Match score" },
          ]}
        />
        <FilterSelect
          label="Order"
          value={filters.order}
          onChange={(v) => update({ order: v as "asc" | "desc" })}
          options={[
            { value: "desc", label: "Descending" },
            { value: "asc", label: "Ascending" },
          ]}
        />
        <div className="flex items-end col-span-2 sm:col-span-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => { setTerm(""); update(DEFAULT_FILTERS); }}
            disabled={loading}
            className="w-full h-[39px]"
          >
            Reset Filters
          </Button>
        </div>
      </div>

      {/* ── Content ──────────────────────────────────────────────────── */}
      {loading ? (
        <div className="flex flex-col gap-2.5">
          {Array.from({ length: 6 }).map((_, i) => (
            <JobCardSkeleton key={i} />
          ))}
        </div>
      ) : error ? (
        <ErrorState message={error} />
      ) : (
        <>
          <JobList
            jobs={jobs}
            onStatusChanged={handleStatusChanged}
            onStatusError={handleStatusError}
            hasResume={hasResume ?? true}
          />

          {/* ── Pagination ─────────────────────────────────────────── */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between gap-3 mt-5">
              <Button
                variant="secondary"
                size="sm"
                disabled={filters.page <= 1 || isPending}
                onClick={() => update({ page: filters.page - 1 })}
              >
                ← Prev
              </Button>
              <span style={{ fontSize: "0.8125rem", color: "var(--color-muted)" }}>
                Page {filters.page} of {totalPages}
              </span>
              <Button
                variant="secondary"
                size="sm"
                disabled={filters.page >= totalPages || isPending}
                onClick={() => update({ page: filters.page + 1 })}
              >
                Next →
              </Button>
            </div>
          )}
        </>
      )}

      <ToastContainer toasts={toasts} onDismiss={dismiss} />
    </div>
  );
}
