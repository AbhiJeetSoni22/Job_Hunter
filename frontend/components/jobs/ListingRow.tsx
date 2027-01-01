import Link from "next/link";
import { LocationBadge, ProfileSignals } from "./LocationCheck";
import type { JobListItem, JobStatus, TopMatchItem } from "@/lib/types";
import { ScoreRing } from "@/components/ui/Motion";
import { ScoreBadge } from "./ScoreBadge";
import { StatusSelect } from "./StatusSelect";
import { RecommendationBadge } from "./RecommendationBadge";
import { NeedsRescoreBadge } from "./NeedsRescoreBadge";
import { ResumeRequiredBadge } from "./ResumeRequiredBadge";

interface ListingProps {
  job: TopMatchItem | JobListItem;
  hasResume: boolean;
  onStatusChanged?: (id: string, status: JobStatus) => void;
  onStatusError?: (message: string) => void;
}

export function ListingRow({ job, hasResume, onStatusChanged, onStatusError }: ListingProps) {
  const catalog = "created_at" in job;
  const date = catalog ? job.posted_at ?? job.created_at : null;
  const initials = job.company.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join("");
  const hue = Array.from(job.company).reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 0);
  return (
    <article className="jh-row">
      <Link className="jh-listing" href={`/jobs/${job.id}`}>
        <span aria-hidden="true" className="jh-monogram" style={{background: `hsl(${hue} 50% 36%)`}}>
          {initials.toUpperCase()}
        </span>
        <div className="min-w-0">
          <h3>{job.title}</h3>
          <p>{job.company}{catalog && job.location && ` · ${job.location}`}</p>
          <div className="jh-tags">
            <span>{job.source === "yc_jobs" ? "YC Jobs" : "RemoteOK"}</span>
            <LocationBadge check={job.location_check} />
            <ProfileSignals job={job} />
            {date && <time dateTime={date}>{new Date(date).toLocaleDateString("en-US", {
              month: "short", day: "numeric", year: "numeric",
            })}</time>}
            {hasResume && <RecommendationBadge label={job.recommendation_label} />}
            {hasResume && catalog && <NeedsRescoreBadge needs={job.needs_rescore} />}
          </div>
        </div>
      </Link>
      <div className="jh-stage">
        <StatusSelect jobId={job.id} status={job.status} onChanged={onStatusChanged} onError={onStatusError} />
      </div>
      <div className="jh-score" aria-label={hasResume && job.match_score !== null ? `${job.match_score}% match` : undefined}>
        {hasResume ? job.match_score === null ? <ScoreBadge score={null} /> :
          <ScoreRing score={job.match_score} size="sm" showLabel /> : <ResumeRequiredBadge />}
      </div>
    </article>
  );
}
