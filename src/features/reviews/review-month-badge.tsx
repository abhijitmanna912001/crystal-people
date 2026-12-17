import { CheckCircle2Icon, CircleDashedIcon, ClockIcon, type LucideIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import type { ReviewTimelineStatus } from "@/features/reviews/review-history";
import { cn } from "@/lib/utils";

const CONFIG: Readonly<Record<ReviewTimelineStatus, { label: string; Icon: LucideIcon }>> = {
  reviewed: { label: "Reviewed", Icon: CheckCircle2Icon },
  pending: { label: "Pending", Icon: ClockIcon },
  missing: { label: "Missing", Icon: CircleDashedIcon },
};

/**
 * State of one month in the history. Icon and word carry the meaning, so
 * colour is never the only cue. Pending is the current review period with no
 * review yet. Missing is an earlier month with no review. Neither is a score.
 */
export function ReviewMonthBadge({ status }: { status: ReviewTimelineStatus }) {
  const { label, Icon } = CONFIG[status];
  return (
    <Badge
      variant={status === "missing" ? "outline" : "secondary"}
      className={cn(
        status === "reviewed" && "bg-success text-success-foreground",
        status === "missing" && "text-muted-foreground",
      )}
    >
      <Icon aria-hidden="true" data-icon="inline-start" />
      {label}
    </Badge>
  );
}
