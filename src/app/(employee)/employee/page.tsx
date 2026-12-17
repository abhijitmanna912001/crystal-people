import type { Metadata } from "next";

import { PageHeader } from "@/components/layout/page-header";

export const metadata: Metadata = {
  title: "My performance",
};

// Placeholder. The personal performance view arrives in a later checkpoint.
export default function EmployeePage() {
  return (
    <PageHeader
      title="My Performance"
      description="Your performance reviews. Content arrives in a later checkpoint."
    />
  );
}
