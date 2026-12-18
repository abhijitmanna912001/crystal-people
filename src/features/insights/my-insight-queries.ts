import "server-only";
import { cache } from "react";
import { requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { queryError } from "@/lib/supabase/query-error";
import type { InsightSource } from "./insight-view";

// The signed-in EMPLOYEE's own approved insight. Takes no argument: who is asking
// comes from the session, never from the request.
//
// Three independent layers decide what comes back:
//   1. the role check below (a manager is sent to their own area);
//   2. the filters in this query: own employee id, approved, not stale;
//   3. Row Level Security, which applies the same rules in the database and also
//      requires the insight's source hash to equal the hash of the employee's
//      CURRENT reviews. If a review changes, the row simply stops coming back.
//
// It reads the user's own client, never a service key. The columns are the ones
// the screen shows. It does not read the insight's id, the employee id, the
// generation, or who created or approved it (the database does not let anyone
// read the last two through the table).
const MY_INSIGHT_COLUMNS = "content, source_review_count, source_first_month, source_last_month, stale_at, approved_at";

/** The id every employee view uses. It is a label for the page, not a database id. */
export const MY_INSIGHT_LABEL = "my-insight";

export const getMyApprovedInsight = cache(async (): Promise<InsightSource | null> => {
  const me = await requireRole("employee");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("ai_insights")
    .select(MY_INSIGHT_COLUMNS)
    .eq("employee_id", me.id)
    .eq("status", "approved")
    .is("stale_at", null)
    .order("approved_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw queryError("load your insight", error);
  if (!data) return null;
  return {
    id: MY_INSIGHT_LABEL,
    status: "approved",
    content: data.content,
    sourceReviewCount: data.source_review_count,
    sourceFirstMonth: data.source_first_month,
    sourceLastMonth: data.source_last_month,
    staleAt: data.stale_at,
    approvedAt: data.approved_at,
  };
});
