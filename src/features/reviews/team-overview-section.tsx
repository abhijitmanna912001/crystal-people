import { listTeamMembers } from "@/features/employees/queries";
import { getReviewWindow, listTeamReviews } from "@/features/reviews/queries";

import { TeamOverviewClient } from "./team-overview-client";
import { listDepartments } from "./team-overview";

/**
 * The manager dashboard body. A Server Component that reads, for THIS request and
 * as the signed-in manager, the team, every review (without feedback text) and
 * the review period. Postgres RLS decides what comes back, and the queries
 * redirect anyone who is not a manager.
 *
 * It reads the session, so it is request-time only: it must sit behind
 * <Suspense>, and none of its data is ever part of the prerendered page.
 */
export async function TeamOverview() {
  const [members, reviews, window] = await Promise.all([
    listTeamMembers(),
    listTeamReviews(),
    getReviewWindow(),
  ]);

  // Only what the dashboard shows goes to the browser: no email or start month,
  // and no feedback text.
  return (
    <TeamOverviewClient
      members={members}
      reviews={reviews}
      departments={listDepartments(members)}
      period={window.referenceMonth}
    />
  );
}
