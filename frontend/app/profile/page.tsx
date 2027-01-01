"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { Horizon } from "@/components/layout/Horizon";
import { clearCandidateProfile, getCandidateProfile, getWorkCountries, saveCandidateProfile } from "@/lib/api";
import { countryName, emptyProfile, formatProfileDate } from "@/lib/profile";
import type { CandidateProfile } from "@/lib/types";

export default function CandidateProfilePage() {
  return <ProtectedRoute><ProfileForm /></ProtectedRoute>;
}

function ProfileForm() {
  const [answers, setAnswers] = useState(emptyProfile);
  const [saved, setSaved] = useState<CandidateProfile | null>(null);
  const [countries, setCountries] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    Promise.all([getCandidateProfile(), getWorkCountries()]).then(([data, codes]) => {
      if (!active) return;
      setCountries([...codes].sort((a, b) => countryName(a).localeCompare(countryName(b), "en")));
      setAnswers(data ?? emptyProfile);
      setSaved(data);
    }).catch(() => {
      if (active) setError("Your profile could not be loaded. Please try again.");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [retry]);

  function change(patch: Partial<CandidateProfile>) {
    setAnswers(prev => ({ ...prev, ...patch }));
    setConfirmClear(false);
    setMessage("");
    setError("");
  }

  const empty = Object.values(answers).every(value => value === null);
  const invalidRange = !!(answers.available_from && answers.available_until &&
    answers.available_from > answers.available_until);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || empty || invalidRange) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await saveCandidateProfile(answers);
      setSaved(result);
      setAnswers(result);
      setMessage(result.work_country ? "Saved. Your job checks are up to date." : "Saved. Add a work country to compare remote locations too.");
    } catch {
      setError("Could not save your answers. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function clear() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await clearCandidateProfile();
      setAnswers(emptyProfile);
      setSaved(null);
      setConfirmClear(false);
      setMessage("Profile cleared. Your résumé and applications are unchanged.");
    } catch {
      setError("Could not clear your profile. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="jh-dashboard fit-profile">
      <section className="jh-hero">
        <Horizon />
        <div className="jh-welcome">
          <h1>Candidate profile</h1>
          <p>Compare your location, graduation and availability with job requirements. Every field is optional.</p>
          <Link href="/jobs" className="text-sm font-semibold hover:underline">← Back to jobs</Link>
        </div>
      </section>
      {loading ? <p role="status">Loading your profile…</p> : countries.length === 0 ? (
        <div role="alert">{error} <button className="jh-profile-link" onClick={() => setRetry(n => n + 1)}>Retry</button></div>
      ) : (
        <div className="fit-columns">
          <form className="jh-panel" onSubmit={submit}>
            <fieldset disabled={busy}>
              <section>
                <h2>Where can you work?</h2>
                <p>Choose the country you would work from. This is separate from citizenship or visa status.</p>
                <div className="fit-fields">
                  <label>Work country
                    <select value={answers.work_country ?? ""} onChange={e => change({ work_country: e.target.value || null })}>
                      <option value="">Skip for now</option>
                      {countries.map(c => <option key={c} value={c}>{countryName(c)}</option>)}
                    </select>
                  </label>
                  <label>Open to relocation
                    <select value={answers.open_to_relocation === null ? "" : String(answers.open_to_relocation)}
                      onChange={e => change({ open_to_relocation: e.target.value === "" ? null : e.target.value === "true" })}>
                      <option value="">Undecided</option><option value="true">Yes</option><option value="false">No</option>
                    </select>
                  </label>
                </div>
              </section>
              <section>
                <h2>When do you graduate?</h2>
                <p>We compare your month with stated graduation dates, including year ranges.</p>
                <div className="fit-fields">
                  <label>Graduation month
                    <input type="month" value={answers.graduation_month?.slice(0, 7) ?? ""}
                      onChange={e => change({ graduation_month: e.target.value ? e.target.value + "-01" : null })} />
                  </label>
                </div>
              </section>
              <section>
                <h2>Internship availability</h2>
                <div className="fit-fields">
                  <label>Available from
                    <input type="date" value={answers.available_from ?? ""}
                      onChange={e => change({ available_from: e.target.value || null })} />
                  </label>
                  <label>Available until
                    <input type="date" value={answers.available_until ?? ""} min={answers.available_from ?? undefined}
                      onChange={e => change({ available_until: e.target.value || null })} />
                  </label>
                </div>
                {invalidRange && <p role="alert">The end date must be on or after the start date.</p>}
              </section>
              <section>
                <div className="flex flex-wrap justify-between items-center gap-3">
                  {saved ? (
                    <button type="button" className="jh-profile-link" onClick={() => setConfirmClear(true)}>Clear profile</button>
                  ) : <Link className="jh-profile-link" href="/jobs">Skip for now</Link>}
                  <button className="jh-primary" type="submit" disabled={empty || invalidRange || busy}>Save profile</button>
                </div>
                {confirmClear && (
                  <div className="mt-4" role="group" aria-label="Confirm profile deletion">
                    <p>Delete all saved eligibility answers and discard unsaved edits?</p>
                    <div className="flex gap-5 mt-3">
                      <button type="button" className="jh-profile-link" onClick={() => setConfirmClear(false)}>Cancel</button>
                      <button type="button" className="jh-profile-link" onClick={clear}>Yes, clear profile</button>
                    </div>
                  </div>
                )}
                {message && <div role="status" className="mt-3">{message} <Link className="jh-profile-link" href="/jobs">View jobs →</Link></div>}
                {error && <p role="alert">{error}</p>}
              </section>
            </fieldset>
          </form>
          <aside className="jh-panel">
            <section>
              <h2>How we check a listing</h2>
              <p>Compare explicit requirements with your answers. Open a job to see the wording behind each check.</p>
            </section>
            <section>
              <strong style={{color:"var(--color-green)"}}>✓ Location matches</strong>
              <p>{answers.work_country ? `Remote (${answers.work_country}) includes ${countryName(answers.work_country)}. Confirm work authorization separately.` : "The remote region includes your work country."}</p>
            </section>
            <section>
              <strong style={{color:"var(--jh-rose)"}}>⚑ Check location</strong>
              <p>The listed remote regions differ from your country. Ask whether you can work from another location.</p>
            </section>
            <section>
              <strong style={{color:"var(--color-amber)"}}>? Check requirements</strong>
              <p>A city or “Remote” alone leaves the work region unclear. These jobs stay visible.</p>
            </section>
            <section>
              <strong>Dates and relocation</strong>
              <p>We compare graduation windows, required work dates and relocation rules separately. A season alone gives no exact dates. Your resume score stays separate.</p>
              <p>Relocation &middot; {answers.open_to_relocation === null ? "Undecided" : answers.open_to_relocation ? "Open to moving" : "Prefer to stay"}</p>
              {answers.graduation_month && <p>Graduation · {formatProfileDate(answers.graduation_month, true)}</p>}
              {(answers.available_from || answers.available_until) && <p>Availability · {formatProfileDate(answers.available_from)} – {formatProfileDate(answers.available_until)}</p>}
            </section>
          </aside>
        </div>
      )}
    </div>
  );
}
