import { unstable_rethrow } from "next/navigation";
import { getMyReviews } from "@/features/reviews/queries";
import { getMyApprovedInsight } from "./my-insight-queries";
import { MyInsightPanel } from "./my-insight-panel";
import { buildMyInsightView, type MyInsightView } from "./my-insight-view";

/**
 * The employee's AI insight, read for THIS request as the signed-in employee.
 * It takes no id, no search parameter and no route parameter: who is asking is
 * the session's. Request-time only, so it sits behind <Suspense>.
 *
 * A problem here never takes the dashboard down: it shows a plain notice in the
 * panel and leaves the rest of the page alone. Next.js control flow (a redirect
 * to sign-in) passes through.
 */
export async function MyInsightSection() {
  let insight: MyInsightView | "none" | "unavailable";
  try {
    const [row, reviews] = await Promise.all([getMyApprovedInsight(), getMyReviews()]);
    // Content or evidence that does not hold up is treated as not shared.
    insight = (row === null ? null : buildMyInsightView(row, reviews)) ?? "none";
  } catch (error) {
    unstable_rethrow(error);
    insight = "unavailable";
  }
  return <MyInsightPanel insight={insight} />;
}
