import type { CandidateProfile } from "./types";

const names = new Intl.DisplayNames(["en"], { type: "region" });

export function countryName(code: string) {
  return names.of(code) || code;
}

export const emptyProfile: CandidateProfile = {
  work_country: null,
  open_to_relocation: null,
  graduation_month: null,
  available_from: null,
  available_until: null,
};

export function formatProfileDate(value: string | null, monthOnly = false) {
  if (!value) return "Not set";
  return new Date(value + "T00:00:00Z").toLocaleDateString("en-US", {
    month: "short", year: "numeric", day: monthOnly ? undefined : "numeric", timeZone: "UTC",
  });
}
