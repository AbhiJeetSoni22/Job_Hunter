import { ListingRow } from "./ListingRow";
import type { JobListItem, JobStatus } from "@/lib/types";

interface JobCardProps {
  job: JobListItem;
  onStatusChanged?: (jobId: string, newStatus: JobStatus) => void;
  onStatusError?: (message: string) => void;
  /** When false, no active resume exists — match badges have no basis. */
  hasResume?: boolean;
}

export function JobCard(props: JobCardProps) {
  return <ListingRow {...props} hasResume={props.hasResume ?? true} />;
}
