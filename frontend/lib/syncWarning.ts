export function syncWarning(runs: unknown): string | null {
  if (!Array.isArray(runs) || !runs.length) return null;
  const failed = runs.filter(run => run?.error);
  if (!failed.length) return null;
  const names = failed.map(run => {
    if (run.source === "yc_jobs") return "YC Jobs";
    if (run.source === "remoteok") return "RemoteOK";
    return run.source || "Unknown source";
  });
  const label = failed.length === runs.length ? "Sync failed" : "Partial sync";
  return `${label} — failed sources: ${names.join(", ")}. Listings from these sources may be out of date.`;
}
