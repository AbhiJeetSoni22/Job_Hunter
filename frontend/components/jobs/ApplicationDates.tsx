"use client";

import { useState } from "react";
import { ApiClientError, updateJob } from "@/lib/api";
import { calendarDay } from "@/lib/calendarDay";
import type { Job, JobUpdateRequest, JobUpdateResponse } from "@/lib/types";
import { Button } from "@/components/ui/Button";

interface Props {
  job: Job;
  disabled: boolean;
  onDirty: (value: boolean) => void;
  onSaved: (result: JobUpdateResponse) => void;
}

export function ApplicationDates({ job, disabled, onDirty, onSaved }: Props) {
  const [changes, setChanges] = useState<JobUpdateRequest>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const active = job.status === "applied" || job.status === "interview";
  const applied = changes.applied_on === undefined ? job.applied_on : changes.applied_on;
  const due = changes.next_follow_up_on === undefined ? job.next_follow_up_on : changes.next_follow_up_on;
  const dirty = Object.keys(changes).length > 0;
  const today = calendarDay();
  const invalid = applied && applied > today ? "Applied date cannot be in the future."
    : applied && due && due < applied ? "Follow-up must be on or after the applied date." : "";

  function edit(field: "applied_on" | "next_follow_up_on", value: string) {
    const next = { ...changes };
    if ((job[field] ?? "") === value) delete next[field];
    else next[field] = value || null;
    setChanges(next);
    onDirty(Object.keys(next).length > 0);
    setError("");
    setMessage("");
  }

  function reset() {
    setChanges({});
    onDirty(false);
    setError("");
    setMessage("");
  }

  async function save() {
    if (invalid || !dirty || busy || disabled) return;
    setBusy(true);
    setError("");
    try {
      const result = await updateJob(job.id, changes);
      onSaved(result);
      reset();
      setMessage("Dates saved.");
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not save dates. Please retry.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <fieldset className="mt-4 pt-4 border-t border-[var(--color-border)] min-w-0" disabled={disabled || busy}>
      <div className="grid gap-4 sm:grid-cols-2 text-sm">
        <label className="grid gap-2 min-w-0 font-semibold">Applied date
          <input type="date" max={today} value={applied ?? ""}
            onChange={e => edit("applied_on", e.target.value)}
            className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 w-full min-w-0 font-normal" />
        </label>
        <label className="grid gap-2 min-w-0 font-semibold">Next follow-up
          <input type="date" min={applied || undefined} value={due ?? ""} disabled={!active}
            onChange={e => edit("next_follow_up_on", e.target.value)}
            className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 w-full min-w-0 font-normal disabled:opacity-60" />
        </label>
      </div>
      <p className="text-sm mt-3 text-[var(--color-subtle)]">
        {active ? "Follow-ups stay through Interview. Saved, Offer and Rejected clear the reminder."
          : "Choose Applied to suggest a follow-up one week later. You can set reminders during Interview too."}
      </p>
      {active && due && <button type="button" onClick={() => edit("next_follow_up_on", "")}
        className="text-sm mt-2 underline underline-offset-4 cursor-pointer">Clear follow-up</button>}
      {(invalid || error) && <p role="alert" className="text-sm text-[var(--color-red)] mt-2">{invalid || error}</p>}
      {dirty && <div className="flex flex-wrap gap-3 mt-3">
        <Button type="button" size="sm" onClick={save} loading={busy} disabled={!!invalid}>Save dates</Button>
        <Button type="button" size="sm" variant="secondary" onClick={reset}>Reset</Button>
      </div>}
      {message && <p className="text-sm mt-2 text-[var(--color-green)]" role="status">{message}</p>}
    </fieldset>
  );
}
