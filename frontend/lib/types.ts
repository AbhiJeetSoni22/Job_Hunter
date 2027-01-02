// ── API envelope ──────────────────────────────────────────────────────────────
// Every backend response is { data: T | null, error: ApiError | null }

export interface ApiError {
  code: string;
  message: string;
}

export interface ApiResponse<T> {
  data: T | null;
  error: ApiError | null;
}

// ── Auth ──────────────────────────────────────────────────────────────────────

export interface User {
  id: string;
  email: string;
  name: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface UserRegisterRequest {
  email: string;
  name: string;
  password: string;
}

export interface UserLoginRequest {
  email: string;
  password: string;
}

export interface TokenResponse {
  access_token: string;
  token_type: string;
}

export interface GoogleExchangeRequest {
  code: string;
}

// ── Resume ────────────────────────────────────────────────────────────────────

export interface Resume {
  id: string;
  filename: string;
  skills: string[];
  uploaded_at: string; // ISO 8601 UTC
}

export interface ResumeUploadResponse extends Resume {
  page_count: number;
  char_count: number;
}

/** Returned by GET /api/jobs — no description, notes, or match_summary */
export interface LocationCheck {
  status: "setup" | "match" | "review" | "unknown";
  remote_country: string | null;
}

export interface RequirementCheck {
  status: LocationCheck["status"];
  evidence: string | null;
  message: string;
}

export interface CandidateProfile {
  work_country: string | null;
  open_to_relocation: boolean | null;
  graduation_month: string | null;
  available_from: string | null;
  available_until: string | null;
}

export interface JobListItem {
  location_check?: LocationCheck | null;
  requirements?: Partial<Record<"graduation" | "availability" | "relocation", RequirementCheck>>;
  id: string;
  title: string;
  company: string;
  company_url: string | null;
  url: string;
  source: JobSource;
  location: string | null;
  status: JobStatus;
  match_score: number | null;
  needs_rescore: boolean;
  recommendation_label: string | null;
  posted_at: string | null;
  created_at: string;
  updated_at: string;
}

/** Returned by GET /api/jobs/:id — full record */
export interface Job extends JobListItem, ApplicationDates {
  description: string;
  notes: string | null;
  missing_skills: string[] | null;
  match_summary: string | null;
  matched_at: string | null;
  resume_uploaded_at: string | null;
}

export interface PaginatedJobList {
  has_work_country?: boolean;
  jobs: JobListItem[];
  total: number;
  page: number;
  page_size: number;
}

export interface JobListParams {
  eligibility?: LocationCheck["status"];
  search?: string;
  page?: number;
  page_size?: number;
  sort_by?: SortBy;
  order?: "asc" | "desc";
  status?: JobStatus;
  source?: JobSource;
  scored?: boolean;
}

export interface JobUpdateRequest extends Partial<ApplicationDates> {
  follow_up_action?: "done" | "snooze";
  expected_follow_up_on?: string;
  status?: JobStatus;
  notes?: string;
}

export interface JobUpdateResponse extends ApplicationDates {
  id: string;
  status: JobStatus;
  notes: string | null;
}

// ── Scoring ───────────────────────────────────────────────────────────────────

export interface ScoreResponse {
  match_score: number;
  missing_skills: string[];
  match_summary: string;
  matched_at: string;
  cached: boolean;
  needs_rescore: boolean;
  recommendation_label: string | null;
}

// ── Dashboard (Phase 5) ──────────────────────────────────────────────────────

export interface TopMatchItem {
  location: string | null;
  url: string;
  missing_skills: string[];
  requirements?: JobListItem["requirements"];
  location_check?: LocationCheck | null;
  id: string;
  title: string;
  company: string;
  match_score: number;
  source: JobSource;
  status: JobStatus;
  recommendation_label: string | null;
}

export interface MatchQualityBreakdown {
  excellent: number;
  good: number;
  possible: number;
  weak: number;
}

export interface DashboardStats {
  has_work_country?: boolean;
  stage_counts?: Partial<Record<JobStatus, number>>;
  total_jobs: number;
  scored_jobs: number;
  average_match_score: number | null;
  best_match_score: number | null;
  applications_submitted: number;
  quality_breakdown: MatchQualityBreakdown;
  top_matches: TopMatchItem[];
}

// ── Scraper ───────────────────────────────────────────────────────────────────

export interface ScraperRun {
  source: JobSource;
  jobs_found: number;
  jobs_new: number;
  error: string | null;
  started_at: string;
  completed_at: string;
}

export interface ScraperRunResult {
  runs: ScraperRun[];
  total_new: number;
  total_scored: number;
  new_job_ids: string[];
  scoring_run_id: string | null;
}

export interface ScoringStatus {
  status: "running" | "completed" | "failed";
  total: number;
  scored: number;
  failed: number;
  pending: number;
  error_message?: string | null;
}

export interface BulkScoreResponse {
  scoring_run_id: string | null;
  total_eligible: number;
  status: "running" | "completed" | "failed";
  message: string;
}

// ── Health ────────────────────────────────────────────────────────────────────

export interface HealthStatus {
  status: "ok" | "degraded";
  database: "connected" | "unreachable";
}
// ── API envelope ──────────────────────────────────────────────────────────────
// Every backend response is { data: T | null, error: ApiError | null }

export interface ApiError {
  code: string;
  message: string;
}

export interface ApiResponse<T> {
  data: T | null;
  error: ApiError | null;
}

// ── Resume ────────────────────────────────────────────────────────────────────

export interface Resume {
  id: string;
  filename: string;
  skills: string[];
  uploaded_at: string; // ISO 8601 UTC
}

export interface ResumeUploadResponse extends Resume {
  page_count: number;
  char_count: number;
}

// ── Jobs ──────────────────────────────────────────────────────────────────────

export type JobStatus =
  | "saved"
  | "applied"
  | "interview"
  | "offer"
  | "rejected";
export type JobSource = "remoteok" | "yc_jobs";
export type SortBy = "created_at" | "posted_at" | "match_score";

/** Returned by GET /api/jobs — no description, notes, or match_summary */
export interface JobListItem {
  id: string;
  title: string;
  company: string;
  company_url: string | null;
  url: string;
  source: JobSource;
  location: string | null;
  status: JobStatus;
  match_score: number | null;
  needs_rescore: boolean;
  recommendation_label: string | null;
  posted_at: string | null;
  created_at: string;
  updated_at: string;
}

/** Returned by GET /api/jobs/:id — full record */
export interface Job extends JobListItem, ApplicationDates {
  description: string;
  notes: string | null;
  missing_skills: string[] | null;
  match_summary: string | null;
  matched_at: string | null;
  resume_uploaded_at: string | null;
}

export interface PaginatedJobList {
  jobs: JobListItem[];
  total: number;
  page: number;
  page_size: number;
}

export interface JobListParams {
  page?: number;
  page_size?: number;
  sort_by?: SortBy;
  order?: "asc" | "desc";
  status?: JobStatus;
  source?: JobSource;
  scored?: boolean;
}

export interface JobUpdateRequest extends Partial<ApplicationDates> {
  follow_up_action?: "done" | "snooze";
  expected_follow_up_on?: string;
  status?: JobStatus;
  notes?: string;
}

export interface JobUpdateResponse extends ApplicationDates {
  id: string;
  status: JobStatus;
  notes: string | null;
}

// ── Scoring ───────────────────────────────────────────────────────────────────

export interface ScoreResponse {
  match_score: number;
  missing_skills: string[];
  match_summary: string;
  matched_at: string;
  cached: boolean;
  needs_rescore: boolean;
  recommendation_label: string | null;
}

// ── Dashboard (Phase 5) ──────────────────────────────────────────────────────

export interface TopMatchItem {
  location: string | null;
  url: string;
  missing_skills: string[];
  requirements?: JobListItem["requirements"];
  id: string;
  title: string;
  company: string;
  match_score: number;
  source: JobSource;
  status: JobStatus;
  recommendation_label: string | null;
}

export interface MatchQualityBreakdown {
  excellent: number;
  good: number;
  possible: number;
  weak: number;
}

export interface DashboardStats {
  total_jobs: number;
  scored_jobs: number;
  average_match_score: number | null;
  best_match_score: number | null;
  applications_submitted: number;
  quality_breakdown: MatchQualityBreakdown;
  top_matches: TopMatchItem[];
}

// ── Scraper ───────────────────────────────────────────────────────────────────

export interface ScraperRun {
  source: JobSource;
  jobs_found: number;
  jobs_new: number;
  error: string | null;
  started_at: string;
  completed_at: string;
}

export interface ScraperRunResult {
  runs: ScraperRun[];
  total_new: number;
  total_scored: number;
  new_job_ids: string[];
  scoring_run_id: string | null;
}

export interface ScoringStatus {
  status: "running" | "completed" | "failed";
  total: number;
  scored: number;
  failed: number;
  pending: number;
  error_message?: string | null;
}

// ── Health ────────────────────────────────────────────────────────────────────

export interface HealthStatus {
  status: "ok" | "degraded";
  database: "connected" | "unreachable";
}

export interface ResumeAnalysisRequest {
  job_description: string;
}

export interface ResumeAnalysisResponse {
  match_score: number;
  summary: string;
  missing_skills: string[];
  strengths: string[];
  suggestions: string[];
  ats_tips: string[];
}

export interface InterviewPrepResponse {
  project_questions: string[];
  technical_questions: string[];
  behavioral_questions: string[];
  topics_to_revise: string[];
  interview_tips: string[];
}

// ── Auth ──────────────────────────────────────────────────────────────────────

export interface User {
  id: string;
  name: string;
  email: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface OtpRequest {
  email: string;
}

export interface OtpVerifyRequest {
  email: string;
  otp: string;
}

export interface OtpResponse {
  message: string;
  email: string;
}

export interface TokenResponse {
  access_token: string;
  token_type: string;
}

// ── Background Task Queue (Phase 1) ──────────────────────────────────────────

export type TaskStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";

export type TaskType = "scrape" | "scoring" | "bulk_score" | string;

export interface TaskResponse {
  id: string;
  task_type: TaskType;
  status: TaskStatus;
  user_id: string | null;
  idempotency_key: string | null;
  attempt_count: number;
  max_attempts: number;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  result: Record<string, unknown> | null;
  error_message: string | null;
}

export interface TaskListParams {
  task_type?: string;
  status?: TaskStatus;
  limit?: number;
}


export interface ApplicationDates {
  applied_on: string | null;
  next_follow_up_on: string | null;
}

export interface DueFollowUp {
  job_id: string;
  title: string;
  company: string;
  next_follow_up_on: string;
}

export interface FollowUpsDue {
  today: string;
  items: DueFollowUp[];
}
