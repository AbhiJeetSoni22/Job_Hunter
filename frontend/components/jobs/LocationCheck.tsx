import Link from "next/link";
import type { Job, LocationCheck } from "@/lib/types";
import { countryName } from "@/lib/profile";

const labels = {
  setup: "Set up profile",
  match: "Location matches",
  review: "Check location",
  unknown: "Check requirements",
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

export function LocationDetails({ job }: { job: Job }) {
  const check = job.location_check;
  if (!check) return null;
  const region = check.remote_country ? countryName(check.remote_country) : null;
  const explanation = {
    setup: "Add a work country to compare your location with this role.",
    match: `The remote option lists ${region}, which matches your work country. Confirm work authorization separately.`,
    review: `The remote option lists ${region}, outside your work country. Check whether another arrangement is possible.`,
    unknown: "The listing gives no clear remote country. Confirm where the employer allows you to work.",
  };
  const season = job.title.match(/\b(summer|spring|winter|fall|autumn)\s+(20\d{2})\b/i);
  return (
    <section className="fit-detail" aria-label="Eligibility check">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-bold text-lg">Can I apply?</h2>
        <Link href="/profile" className="jh-profile-link">
          {check.status === "setup" ? "Set up profile" : "Edit profile"} →
        </Link>
      </div>
      <LocationBadge check={check} />
      <p>{explanation[check.status]}</p>
      {job.location && <blockquote>Listing location: “{job.location}”</blockquote>}
      <div className="fit-facts">
        <div><strong>Graduation</strong><p>Check the employer’s graduation window. A role’s year alone doesn’t establish one.</p></div>
        <div><strong>Availability</strong><p>{season ? `The title mentions ${season[0]}. Confirm the exact dates and whether the opening is current.` : "Confirm the start date and required duration with the employer."}</p></div>
      </div>
      <p>Location is checked separately from your résumé score. Other requirements may apply.</p>
    </section>
  );
}
