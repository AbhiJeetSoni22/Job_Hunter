import Link from "next/link";
import type { Job, JobListItem, LocationCheck } from "@/lib/types";
import { countryName } from "@/lib/profile";

const labels = {
  setup: "Set up profile",
  match: "Location matches",
  review: "Check location",
  unknown: "Location unclear",
};

export function LocationBadge({ check }: { check?: LocationCheck | null }) {
  if (!check) return null;
  return (
    <span className="fit-badge" data-result={check.status}>
      <span aria-hidden="true">{check.status === "match" ? "✓" : check.status === "setup" ? "+" : "?"}</span>
      {labels[check.status]}
    </span>
  );
}

const fields = {
  graduation: "Graduation",
  availability: "Availability",
  relocation: "Relocation",
};
const fieldKeys = Object.keys(fields) as (keyof typeof fields)[];
const outcomes = { setup: "Add details", match: "Matches", review: "Review", unknown: "Confirm" };

export function ProfileSignals({ job }: { job: Pick<JobListItem, "requirements"> }) {
  return (
    <>
      {fieldKeys.map(field => {
        const check = job.requirements?.[field];
        if (!check || check.status === "unknown") return null;
        return (
          <span key={field} className="fit-badge" data-result={check.status}>
            {fields[field]}: {outcomes[check.status].toLowerCase()}
          </span>
        );
      })}
    </>
  );
}

export function LocationDetails({ job }: { job: Job }) {
  const check = job.location_check;
  if (!check) return null;
  const region = check.remote_country ? countryName(check.remote_country) : null;
  const explanation = {
    setup: "Add a work country to compare your location with this role.",
    match: region ? `The remote option lists ${region}, which matches your work country. Confirm work authorization separately.`
      : "The listed remote options cover your work country. Check work authorization separately.",
    review: region ? `The remote option lists ${region}, outside your work country. Check whether another arrangement is possible.`
      : "Your work country is outside the listed remote regions. Ask about other arrangements.",
    unknown: "The listing gives no clear remote country. Confirm where the employer allows you to work.",
  };
  const season = job.title.match(/\b(summer|spring|winter|fall|autumn)\s+(20\d{2})\b/i);
  return (
    <section className="fit-detail" aria-label="Eligibility check">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-bold text-lg">How do my details compare?</h2>
        <Link href="/profile" className="jh-profile-link">
          {check.status === "setup" ? "Set up profile" : "Edit profile"} →
        </Link>
      </div>
      <LocationBadge check={check} />
      <p>{explanation[check.status]}</p>
      {job.location && <blockquote>Listing location: “{job.location}”</blockquote>}
      <div className="fit-facts">
        {fieldKeys.map(field => {
          const result = job.requirements?.[field];
          const status = result?.status ?? "unknown";
          const fallback = {
            graduation: "No explicit graduation window found. Confirm eligible graduation months.",
            availability: season
              ? `The title mentions ${season[0]}. Confirm the exact dates with the employer.`
              : "No exact required dates found. Confirm the start date and duration.",
            relocation: "No clear relocation rule found. Check whether you need to move.",
          };
          return (
            <div key={field}>
              <div className="flex items-center justify-between flex-wrap gap-2">
                <strong>{fields[field]}</strong>
                <span className="fit-badge" data-result={status}>{outcomes[status]}</span>
              </div>
              <p>{result?.message ?? fallback[field]}</p>
              {result?.evidence && <blockquote>{result.evidence}</blockquote>}
            </div>
          );
        })}
      </div>
      <p>These checks use the listing text and your saved answers. They do not change your resume score or hide openings.</p>
    </section>
  );
}
