import { Badge } from "@/components/ui/badge";
import { getReviewWindow } from "@/features/reviews/queries";

import { formatMonth } from "./months";

/** "Review period: December 2026", from the database. Request-time: wrap in <Suspense>. */
export async function ReviewPeriodBadge() {
  const { referenceMonth } = await getReviewWindow();
  return (
    <Badge variant="secondary" className="h-7 px-3 text-sm">
      Review period: {formatMonth(referenceMonth)}
    </Badge>
  );
}
