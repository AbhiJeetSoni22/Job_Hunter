/**
 * lib/api.ts — centralised backend client
 *
 * All fetch calls go here. Components never call fetch directly.
 *
 * Base URL resolution:
 *   - Browser:     relative /api/* → proxied to localhost:8000 by next.config.ts
 *   - Server-side: API_BASE_URL env var (server-only, not exposed to browser)
 *                  falls back to http://localhost:8000
 *
 * Error contract:
 *   - Network / timeout      → throws ApiClientError("NETWORK_ERROR")
 *   - Non-JSON response      → throws ApiClientError("INVALID_RESPONSE")
 *   - Backend error envelope → throws ApiClientError from error.code / error.message
 *   - Non-2xx with no body   → throws ApiClientError("UNKNOWN_ERROR")
 */

import type {
  ApiResponse,
  DashboardStats,
  FollowUpsDue,
  HealthStatus,
  Job,
  JobListParams,
  CandidateProfile,
  JobUpdateRequest,
  JobUpdateResponse,
  PaginatedJobList,
  Resume,
  ResumeUploadResponse,
  BulkScoreResponse,
  ScoreResponse,
  ScoringStatus,
  ScraperRun,
  ScraperRunResult,
  ResumeAnalysisResponse,
  InterviewPrepResponse,
  User,
  OtpRequest,
  OtpVerifyRequest,
  OtpResponse,
  TokenResponse,
  TaskResponse,
  TaskListParams,
} from "./types";

// ── Client error class ────────────────────────────────────────────────────────

export class ApiClientError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "ApiClientError";
    this.code = code;
  }
}

// ── Config ────────────────────────────────────────────────────────────────────

const REQUEST_TIMEOUT_MS = 120_000;

/**
 * Direct backend URL for browser-level OAuth initiation.
 * Bypasses Next.js rewrites so the browser interacts directly with the backend domain,
 * ensuring CSRF state cookies (oauth_state, oauth_verifier) are stored on the backend domain
 * and sent back when Google redirects to the backend callback.
 */
const publicApiBase = (process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:8000").replace(/\/+$/, "");
export const GOOGLE_AUTH_URL = `${publicApiBase}/api/auth/google`;

function baseUrl(): string {
  if (typeof window === "undefined") {
    // Server-side: use API_BASE_URL (not exposed to browser, safe for internal URLs)
    return process.env.API_BASE_URL ?? "http://localhost:8000";
  }
  // Browser: empty string → Next.js rewrite proxy handles /api/* → backend
  return "";
}

function getStoredToken(): string | null {
  if (typeof window !== "undefined") {
    return localStorage.getItem("token");
  }
  return null;
}

// ── Core fetch wrapper ────────────────────────────────────────────────────────

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const url = `${baseUrl()}${path}`;

  const token = getStoredToken();
  const authHeader: Record<string, string> = token
    ? { Authorization: `Bearer ${token}` }
    : {};

  // Build headers — never set Content-Type for FormData;
  // the browser must set it with the correct multipart boundary.
  const isFormData = init?.body instanceof FormData;
  const headers: HeadersInit = isFormData
    ? { ...authHeader, ...(init?.headers as Record<string, string>) }
    : {
        "Content-Type": "application/json",
        ...authHeader,
        ...(init?.headers as Record<string, string>),
      };

  // 15-second timeout via AbortController
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      headers,
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new ApiClientError(
        "TIMEOUT",
        "Request timed out after 120 seconds.",
      );
    }
    throw new ApiClientError("NETWORK_ERROR", "Could not reach the server.");
  } finally {
    clearTimeout(timeoutId);
  }

  // 204 No Content (DELETE /api/resume has no body)
  if (res.status === 204) {
    return undefined as T;
  }

  // Guard against non-JSON responses (nginx error pages, proxy errors, etc.)
  const contentType = res.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    throw new ApiClientError(
      "INVALID_RESPONSE",
      `Expected JSON but got "${contentType}" (status ${res.status}).`,
    );
  }

  const json: ApiResponse<T> = await res.json();

  if (!res.ok || json.error) {
    throw new ApiClientError(
      json.error?.code ?? "UNKNOWN_ERROR",
      json.error?.message ?? `Request failed (${res.status}).`,
    );
  }

  return json.data as T;
}

// ── Health ────────────────────────────────────────────────────────────────────

export async function getHealth(): Promise<HealthStatus> {
  return apiFetch<HealthStatus>("/api/health");
}

// ── Resume ────────────────────────────────────────────────────────────────────

export function getCandidateProfile() {
  return apiFetch<CandidateProfile | null>("/api/profile");
}

export function getWorkCountries() {
  return apiFetch<string[]>("/api/profile/countries");
}

export function saveCandidateProfile(profile: CandidateProfile) {
  return apiFetch<CandidateProfile>("/api/profile", {
    method: "PUT",
    body: JSON.stringify(profile),
  });
}

export function clearCandidateProfile() {
  return apiFetch<void>("/api/profile", { method: "DELETE" });
}

export async function getResume(): Promise<Resume | null> {
  try {
    return await apiFetch<Resume>("/api/resume");
  } catch (err) {
    if (err instanceof ApiClientError && err.code === "NO_RESUME") return null;
    throw err;
  }
}

export async function uploadResume(file: File): Promise<ResumeUploadResponse> {
  const form = new FormData();
  form.append("file", file);
  return apiFetch<ResumeUploadResponse>("/api/resume", {
    method: "POST",
    body: form,
  });
}

export async function deleteResume(): Promise<void> {
  return apiFetch<void>("/api/resume", { method: "DELETE" });
}

// ── Jobs ──────────────────────────────────────────────────────────────────────

export async function getJobs(
  params: JobListParams = {},
): Promise<PaginatedJobList> {
  const qs = new URLSearchParams();
  if (params.page !== undefined) qs.set("page", String(params.page));
  if (params.page_size !== undefined)
    qs.set("page_size", String(params.page_size));
  if (params.sort_by) qs.set("sort_by", params.sort_by);
  if (params.order) qs.set("order", params.order);
  if (params.status) qs.set("status", params.status);
  if (params.source) qs.set("source", params.source);
  if (params.scored !== undefined) qs.set("scored", String(params.scored));
  if (params.search) qs.set("search", params.search);
  if (params.eligibility) qs.set("eligibility", params.eligibility);

  const query = qs.toString() ? `?${qs}` : "";
  return apiFetch<PaginatedJobList>(`/api/jobs${query}`);
}

export async function getJob(id: string): Promise<Job> {
  return apiFetch<Job>(`/api/jobs/${id}`);
}

// Re-read the offset on every request: the user can travel or cross DST.
function calendarHeaders() {
  return { "X-UTC-Offset-Minutes": String(-new Date().getTimezoneOffset()) };
}

export function getDueFollowUps() {
  return apiFetch<FollowUpsDue>("/api/dashboard/follow-ups", {
    headers: calendarHeaders(),
    cache: "no-store",
  });
}

export async function updateJob(
  id: string,
  body: JobUpdateRequest,
): Promise<JobUpdateResponse> {
  return apiFetch<JobUpdateResponse>(`/api/jobs/${id}`, {
    headers: calendarHeaders(),
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export async function scoreJob(
  id: string,
  options?: { force?: boolean },
): Promise<ScoreResponse> {
  const query = options?.force ? "?force=true" : "";
  return apiFetch<ScoreResponse>(`/api/jobs/${id}/score${query}`, { method: "POST" });
}

export async function bulkScoreJobs(options?: {
  include_stale?: boolean;
  limit?: number;
}): Promise<BulkScoreResponse> {
  const qs = new URLSearchParams();
  if (options?.include_stale !== undefined) {
    qs.set("include_stale", String(options.include_stale));
  }
  if (options?.limit !== undefined) {
    qs.set("limit", String(options.limit));
  }
  const query = qs.toString() ? `?${qs.toString()}` : "";
  return apiFetch<BulkScoreResponse>(`/api/jobs/bulk-score${query}`, { method: "POST" });
}

export async function recoverStuckRuns(): Promise<{
  reconciled_count: number;
  reconciled_ids: string[];
}> {
  return apiFetch<{
    reconciled_count: number;
    reconciled_ids: string[];
  }>("/api/scraper/recover-stuck-runs", {
    method: "POST",
  });
}

export async function deleteJob(id: string): Promise<void> {
  return apiFetch<void>(`/api/jobs/${id}`, { method: "DELETE" });
}

export async function generateInterviewPrep(
  id: string,
): Promise<InterviewPrepResponse> {
  return apiFetch<InterviewPrepResponse>(`/api/jobs/${id}/interview-prep`, {
    method: "POST",
  });
}

// ── Scraper & Tasks (Phase 1) ────────────────────────────────────────────────

export async function runScraper(): Promise<ScraperRunResult> {
  return apiFetch<ScraperRunResult>("/api/scraper/run", { method: "POST" });
}

export async function enqueueScraper(): Promise<TaskResponse> {
  return apiFetch<TaskResponse>("/api/scraper/enqueue", { method: "POST" });
}

export async function getScraperStatus(): Promise<ScraperRun[]> {
  return apiFetch<ScraperRun[]>("/api/scraper/status");
}

export async function getScoringStatus(runId: string): Promise<ScoringStatus> {
  const qs = new URLSearchParams({ run_id: runId });
  return apiFetch<ScoringStatus>(`/api/scraper/scoring-status?${qs}`);
}

export async function getTask(taskId: string): Promise<TaskResponse> {
  return apiFetch<TaskResponse>(`/api/tasks/${taskId}`);
}

export async function listTasks(params?: TaskListParams): Promise<TaskResponse[]> {
  const qs = new URLSearchParams();
  if (params?.task_type) {
    qs.set("task_type", params.task_type);
  }
  if (params?.status) {
    qs.set("status", params.status);
  }
  if (params?.limit !== undefined) {
    qs.set("limit", String(params.limit));
  }
  const query = qs.toString() ? `?${qs.toString()}` : "";
  return apiFetch<TaskResponse[]>(`/api/tasks${query}`);
}

export async function cancelTask(taskId: string): Promise<TaskResponse> {
  return apiFetch<TaskResponse>(`/api/tasks/${taskId}/cancel`, { method: "POST" });
}

// ── Dashboard ─────────────────────────────────────────────────────────────────

export async function getDashboardStats(): Promise<DashboardStats> {
  return apiFetch<DashboardStats>("/api/dashboard/stats");
}

export async function analyzeResume(
  jobDescription: string,
): Promise<ResumeAnalysisResponse> {
  return apiFetch<ResumeAnalysisResponse>("/api/resume/analyze", {
    method: "POST",
    body: JSON.stringify({ job_description: jobDescription }),
  });
}

// ── Auth ──────────────────────────────────────────────────────────────────────

export async function requestOtp(email: string): Promise<OtpResponse> {
  return apiFetch<OtpResponse>("/api/auth/otp/request", {
    method: "POST",
    body: JSON.stringify({ email }),
  });
}

export async function verifyOtp(email: string, otp: string): Promise<TokenResponse> {
  return apiFetch<TokenResponse>("/api/auth/otp/verify", {
    method: "POST",
    body: JSON.stringify({ email, otp }),
  });
}

export async function getMe(): Promise<User> {
  return apiFetch<User>("/api/auth/me");
}

export async function exchangeGoogleCode(code: string): Promise<TokenResponse> {
  return apiFetch<TokenResponse>("/api/auth/google/exchange", {
    method: "POST",
    body: JSON.stringify({ code }),
  });
}
