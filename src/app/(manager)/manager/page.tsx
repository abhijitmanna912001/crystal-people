import type { Metadata } from "next";

import { PageHeader } from "@/components/layout/page-header";

export const metadata: Metadata = {
  title: "Manager overview",
};

// Placeholder. The team overview arrives in a later checkpoint.
export default function ManagerPage() {
  return (
    <PageHeader
      title="Overview"
      description="Team performance overview. Content arrives in a later checkpoint."
    />
  );
}
