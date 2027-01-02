"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiClientError, getDueFollowUps, updateJob } from "@/lib/api";
import { calendarDay, displayDay } from "@/lib/calendarDay";
import type { DueFollowUp, FollowUpsDue } from "@/lib/types";
import { Icon } from "./Trail";

function Reminder({ item, today, remove }: {
  item: DueFollowUp; today: string; remove: (id: string, message: string) => void;
}) {
  const [busy, setBusy] = useState<"done" | "snooze" | null>(null);
  const [error, setError] = useState("");
  const due = item.next_follow_up_on;
  const late = due < today;

  async function change(action: "done" | "snooze") {
    if (busy) return;
    setBusy(action);
    setError("");
    try {
      const saved = await updateJob(item.job_id, {
        follow_up_action: action, expected_follow_up_on: due,
      });
      const result = saved.next_follow_up_on
        ? "Snoozed until " + displayDay(saved.next_follow_up_on) : "Follow-up done";
      remove(item.job_id, result + " · " + item.company);
    } catch (e) {
      setError(e instanceof ApiClientError ? e.message : "Could not save. Please retry.");
      setBusy(null);
    }
  }

  return (
    <li className="due-row">
      <div className="due-date" data-late={late}>
        <strong>{late ? "Overdue" : "Today"}</strong>
        <time dateTime={due}>{displayDay(due)}</time>
      </div>
      <Link href={"/jobs/" + item.job_id} className="due-job">
        <b>{item.title}</b>
        <span>{item.company}</span>
      </Link>
      <div className="due-controls" role="group" aria-label={"Follow-up for " + item.title + " at " + item.company}>
        <button disabled={!!busy} onClick={() => change("done")}>
          <Icon name="check"/>{busy === "done" ? "Saving…" : "Done"}
        </button>
        <button disabled={!!busy} onClick={() => change("snooze")}>
          {busy === "snooze" ? "Saving…" : "Snooze 3 days"}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
    </li>
  );
}

export function FollowUps() {
  const [data, setData] = useState<FollowUpsDue | null>(null);
  const [failed, setFailed] = useState(false);
  const [message, setMessage] = useState("");
  const request = useRef(0);

  const refresh = useCallback(async () => {
    const token = ++request.current;
    setFailed(false);
    try {
      const result = await getDueFollowUps();
      if (token === request.current) setData(result);
    } catch {
      if (token === request.current) setFailed(true);
    }
  }, []);

  useEffect(() => {
    let date = calendarDay();
    function checkDay() {
      if (document.hidden || date === calendarDay()) return;
      date = calendarDay();
      void refresh();
    }
    void refresh();
    const timer = setInterval(checkDay, 30000);
    document.addEventListener("visibilitychange", checkDay);
    window.addEventListener("pageshow", checkDay);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", checkDay);
      window.removeEventListener("pageshow", checkDay);
    };
  }, [refresh]);

  function remove(id: string, confirmation: string) {
    request.current++;
    setData(prev => prev && { ...prev, items: prev.items.filter(row => row.job_id !== id) });
    setMessage(confirmation);
  }

  return (
    <section className="trail-card due-panel" aria-labelledby="follow-title">
      <div className="due-head">
        <h2 id="follow-title">Follow-ups due</h2>
        {data && data.items.length > 0 && <span>{data.items.length}</span>}
        <Link href="/jobs?status=applied">Applied jobs <Icon name="arrow"/></Link>
      </div>
      {failed ? <p role="alert">Couldn’t load follow-ups. <button onClick={refresh}>Try again</button></p>
        : !data ? <p role="status">Checking your follow-ups…</p>
        : !data.items.length ? <p>No follow-ups due. Mark a job as applied to schedule a reminder for next week.</p>
        : <ol>{data.items.map(item =>
          <Reminder key={item.job_id + item.next_follow_up_on} item={item} today={data.today} remove={remove} />
        )}</ol>}
      <div role="status" className="due-feedback">{message}</div>
    </section>
  );
}
