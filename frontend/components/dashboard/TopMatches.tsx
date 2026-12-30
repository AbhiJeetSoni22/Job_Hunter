"use client";

import Link from "next/link";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Button } from "@/components/ui/Button";
import { ListingRow } from "@/components/jobs/ListingRow";
import { TopMatchRowSkeleton } from "@/components/ui/Skeleton";
import type { TopMatchItem, JobStatus } from "@/lib/types";

interface TopMatchesProps {
  matches: TopMatchItem[];
  loading: boolean;
  /** When false, no active resume exists — match data has no basis. */
  hasResume: boolean;
  onStatusChanged?: (jobId: string, newStatus: JobStatus) => void;
  onStatusError?: (message: string) => void;
}

export function TopMatches({
  matches,
  loading,
  hasResume,
  onStatusChanged,
  onStatusError,
}: TopMatchesProps) {
  return (
    <Card
      padding="none"
      className="card-elevated overflow-hidden border h-full flex flex-col justify-between jh-panel"
      style={{ borderColor: "var(--color-accent-border)" }}
    >
      {/* Card Header Bar */}
      <div
        className="flex items-center justify-between px-4 sm:px-6 py-4 border-b"
        style={{
          borderColor: "var(--color-border)",
          background: "linear-gradient(180deg, rgba(143, 23, 51, 0.09) 0%, transparent 100%)",
        }}
      >
        <div className="flex items-center gap-2.5">
          <span className="text-lg" style={{ color: "var(--color-gold)" }}>✦</span>
          <div>
            <h2
              className="text-base sm:text-lg font-extrabold tracking-tight"
              style={{ color: "var(--color-text)" }}
            >
              Top matches
            </h2>
            <p className="text-xs mt-0.5" style={{ color: "var(--color-subtle)" }}>
              Ranked by résumé match
            </p>
          </div>
        </div>

        <Link href="/jobs?scored=true" className="text-xs font-semibold hover:underline hidden sm:inline-block" style={{ color: "var(--color-gold)" }}>
          View all scored →
        </Link>
      </div>

      {/* Content Area */}
      <div className="flex-1">
        {loading ? (
          <ul className="divide-y" style={{ borderColor: "var(--color-border)" }}>
            {Array.from({ length: 5 }).map((_, i) => (
              <li key={i}>
                <TopMatchRowSkeleton />
              </li>
            ))}
          </ul>
        ) : !hasResume ? (
          <div className="p-6">
            <EmptyState
              icon="📄"
              title="Upload your resume to unlock AI-powered job matching"
              description="Personalized recommendations, match scores (0–100%), and missing skill analysis appear here once you upload your resume."
              action={
                <Link href="/resume">
                  <Button size="md">Upload Resume Now</Button>
                </Link>
              }
            />
          </div>
        ) : matches.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon="🎯"
              title="No scored opportunities yet"
              description="Click 'Sync Jobs' above to pull fresh openings and score them against your technical profile."
              action={
                <Link href="/jobs">
                  <Button size="sm" variant="secondary">Browse All Jobs</Button>
                </Link>
              }
            />
          </div>
        ) : (
          <ul className="divide-y" style={{ borderColor: "var(--color-border)" }}>
            {matches.map(job => (
              <li key={job.id}>
                <ListingRow job={job} hasResume={hasResume} onStatusChanged={onStatusChanged} onStatusError={onStatusError} />
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Card Footer Bar */}
      {matches.length > 0 && (
        <div
          className="px-4 sm:px-6 py-3 border-t flex items-center justify-between text-xs"
          style={{
            borderColor: "var(--color-border)",
            background: "var(--color-bg)",
          }}
        >
          <span style={{ color: "var(--color-muted)" }}>
            Showing top {matches.length} matches
          </span>
          <Link href="/jobs" className="font-medium hover:underline" style={{ color: "var(--color-gold)" }}>
            Explore full database →
          </Link>
        </div>
      )}
    </Card>
  );
}
