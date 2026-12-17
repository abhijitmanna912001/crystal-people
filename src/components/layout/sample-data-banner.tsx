import { SYNTHETIC_DATA_NOTICE } from "@/features/employees/synthetic-notice";

/**
 * Persistent, non-dismissible strip. It has no state and no storage, so the
 * demo status is always visible.
 */
export function SampleDataBanner() {
  return (
    <div
      role="note"
      className="border-b bg-accent px-4 py-2 text-center text-xs font-medium text-accent-foreground"
    >
      {SYNTHETIC_DATA_NOTICE}
    </div>
  );
}
