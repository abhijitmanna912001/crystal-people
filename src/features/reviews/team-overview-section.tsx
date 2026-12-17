import { DEPARTMENTS, MOCK_EMPLOYEES } from "@/features/employees/mock-data";
import { MOCK_REFERENCE_MONTH, MOCK_REVIEWS } from "@/features/reviews/mock-data";

import { TeamOverviewClient } from "./team-overview-client";

/**
 * The manager dashboard body. A Server Component that reads synthetic data
 * synchronously (no request APIs), so the page stays in the static prerender.
 * It hands the data to a Client Component that merges in the session's demo
 * changes. Later phases replace the data source, not this component's shape.
 */
export function TeamOverview() {
  // Only what the dashboard shows goes to the browser: no email or start
  // month, and no feedback text (the dashboard never displays it).
  const members = MOCK_EMPLOYEES.map(({ id, name, jobTitle, department }) => ({
    id,
    name,
    jobTitle,
    department,
  }));
  const reviews = MOCK_REVIEWS.map((review) => ({ ...review, feedback: "" }));

  return (
    <TeamOverviewClient
      members={members}
      reviews={reviews}
      departments={DEPARTMENTS}
      period={MOCK_REFERENCE_MONTH}
    />
  );
}
