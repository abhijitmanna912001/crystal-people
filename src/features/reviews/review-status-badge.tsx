import { CheckCircle2Icon, ClockIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

import type { ReviewStatus } from "./team-overview";

const STATUS_LABELS: Readonly<Record<ReviewStatus, string>> = {
  completed: "Completed",
  pending: "Pending",
};

/**
 * Review status for the current period. An icon and the word carry the
 * meaning, so colour is never the only cue. Pending is neutral on purpose:
 * the data has no due dates, so nothing is "overdue".
 */
export function ReviewStatusBadge({ status }: { status: ReviewStatus }) {
  return (
    <Badge
      variant="secondary"
      className={cn(
        status === "completed" && "bg-success text-success-foreground",
        status === "pending" && "bg-secondary text-secondary-foreground",
      )}
    >
      {status === "completed" ? (
        <CheckCircle2Icon aria-hidden="true" data-icon="inline-start" />
      ) : (
        <ClockIcon aria-hidden="true" data-icon="inline-start" />
      )}
      {STATUS_LABELS[status]}
    </Badge>
  );
}
