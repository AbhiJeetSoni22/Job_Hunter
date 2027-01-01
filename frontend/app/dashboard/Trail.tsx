import Link from "next/link";
import { LocationBadge, ProfileSignals } from "@/components/jobs/LocationCheck";
import { useEffect, useState } from "react";
import { getJob, updateJob } from "@/lib/api";
import type { DashboardStats, Job, JobStatus, TopMatchItem } from "@/lib/types";

const stages = {
  saved: "Tracked", applied: "Applied", interview: "Interview", offer: "Offer", rejected: "Rejected",
};

const paths = {
  sync: "M20 10a8 8 0 0 0-14-3L3 10m0-6v6h6m-5 4a8 8 0 0 0 14 3l3-3m0 6v-6h-6",
  arrow: "M5 12h14m-6-6 6 6-6 6",
  out: "M6 18 18 6M6 6h12v12",
  check: "M4 12l5 5L20 6",
  pin: "M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0 M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  resume: "M5 2h10l4 4v16H5zM9 11h6m-6 5h4",
  saved: "M5 21V3h14v18l-7-5z",
  applied: "M3 10 21 3l-7 18-3-8zM11 13 21 3",
  interview: "M3 4h18v13H10l-5 4v-4H3zM8 10h8",
  offer: "M6 3h12v7a6 6 0 0 1-12 0zM6 5H2q0 7 5 7M18 5h4q0 7-5 7M12 16v5m-4 0h8",
  rejected: "M7 7l10 10M7 17 17 7",
};

export function Icon({ name }: { name: keyof typeof paths }) {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;
}

export function Terrain() {
  return <svg className="terrain" viewBox="0 0 660 144" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <g fill="none" stroke="currentColor" strokeWidth="1">
      {Array.from({ length: 30 }, (_, i) => (
        <path key={i} transform={`translate(${i*12} ${-i*3})`}
          d="M-40 -45 C130 -12 -72 102 101 85 S88 216 237 258" />
      ))}
      {Array.from({ length: 13 }, (_, i) => (
        <path key={i} transform={`translate(550 138) scale(${0.22+i*.12})`}
          d="M-102 6C-74-10-94-74-17-64S77-106 126-49S129 36 56 39S-145 93-102 6Z" />
      ))}
    </g>
    <path d="M68 124C124 55 139 133 207 98S192 28 288 47S340 116 406 76" fill="none" stroke="var(--trail-ink)" strokeWidth="2" strokeDasharray="5 6" strokeLinecap="round"/>
    <circle cx="68" cy="124" r="5" fill="var(--color-surface)" stroke="var(--trail-ink)" strokeWidth="3"/>
    <path d="M397 61a12 12 0 1 1 20 0l-10 15z" fill="var(--trail-ink)"/>
    <circle cx="407" cy="54" r="4" fill="var(--color-bg)"/>
  </svg>;
}

export function Match({ item, changed }: { item: TopMatchItem; changed: (id:string, status:JobStatus)=>void }) {
  const [job, setJob] = useState<Job | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    getJob(item.id).then(data => {
      if (active) setJob(data);
    }).catch(() => {
      if (active) setFailed(true);
    });
    return () => { active = false; };
  }, [item.id, attempt]);

  async function markApplied() {
    setSaving(true);
    setError(false);
    try {
      await updateJob(item.id, { status: "applied" });
      changed(item.id, "applied");
    } catch {
      setError(true);
    } finally {
      setSaving(false);
    }
  }

  const missing = job?.missing_skills ?? [];
  const tracked = item.status === "saved";
  return <li className="trail-card match">
    <div className="meter" aria-label={`${item.match_score}% match`}>
      <svg viewBox="0 0 64 64" aria-hidden="true">
        <circle cx="32" cy="32" r="29" />
        <circle cx="32" cy="32" r="29" pathLength="100" strokeDasharray={`${item.match_score} 100`} />
      </svg>
      <strong>{item.match_score}<small>%</small></strong>
    </div>
    <div className="role">
      <h3><Link href={`/jobs/${item.id}`}>{item.title}</Link></h3>
      <div className="meta"><b>{item.company}</b>{job?.location && <span><Icon name="pin"/>{job.location}</span>}</div>
      <div className="flex flex-wrap gap-2 mt-2">
        <LocationBadge check={job?.location_check ?? item.location_check} />
        <ProfileSignals job={job ?? item} />
      </div>
      {missing.length > 0 && <div className="skills">Missing skills
        {missing.slice(0,3).map((skill,i) => <span key={i}>{skill}</span>)}
        {missing.length > 3 && <Link href={`/jobs/${item.id}`}>+{missing.length-3} more</Link>}
      </div>}
      {!job && (failed ? <span role="alert">Details unavailable. <button onClick={() => {setFailed(false); setAttempt(n=>n+1);}}>Retry</button></span> : <span>Loading details…</span>)}
    </div>
    <div className="actions">
      {job && /^https?:\/\//i.test(job.url) && <a className="apply" href={job.url} target="_blank" rel="noopener noreferrer">Apply <Icon name="out"/></a>}
      {tracked ? <button disabled={saving} onClick={markApplied} aria-label={`Mark as applied: ${item.title} at ${item.company}`}><Icon name="check"/>{saving ? "Updating…" : "Mark as applied"}</button>
        : <Link href={`/jobs/${item.id}`}><Icon name={item.status}/>{stages[item.status]}</Link>}
      {error && <span role="alert">Update failed. Try again.</span>}
    </div>
  </li>;
}

export function Sidebar({ stats, resume }: { stats: DashboardStats; resume: boolean | null }) {
  return <aside>
    <section className="trail-card">
      <h2>Your pipeline</h2>
      {(Object.keys(stages) as JobStatus[]).map(stage => (
        <Link key={stage} className={`stop ${stage}`} href={`/jobs?status=${stage}`}>
          <span><Icon name={stage}/></span>{stages[stage]}
          <strong>{stats.stage_counts?.[stage] ?? (stage==="applied" ? stats.applications_submitted : "—")}</strong>
        </Link>
      ))}
    </section>
    <section className="trail-card">
      <h2>Your profile</h2>
      <Link href="/resume"><Icon name="resume"/>{resume === null ? "Check resume" : resume ? "Resume active" : "Upload resume"}<Icon name="arrow"/></Link>
      <Link href="/profile"><Icon name="pin"/>{stats.has_work_country ? "Work country set" : "Set work country"}<Icon name="arrow"/></Link>
    </section>
  </aside>;
}
