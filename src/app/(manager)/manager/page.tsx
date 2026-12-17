import type { Metadata } from "next";

import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { MOCK_REFERENCE_MONTH } from "@/features/reviews/mock-data";
import { formatMonth } from "@/features/reviews/months";
import { TeamOverview } from "@/features/reviews/team-overview-section";

export const metadata: Metadata = {
  title: "Manager overview",
};

// Synchronous Server Component: synthetic data, no request APIs.
export default function ManagerPage() {
  return (
    <>
      <PageHeader
        title="Overview"
        description="Review status and performance for your team."
        actions={
          <Badge variant="secondary" className="h-7 px-3 text-sm">
            Review period: {formatMonth(MOCK_REFERENCE_MONTH)}
          </Badge>
        }
      />
      <TeamOverview />
    </>
  );
}
