// The demo's fixed review period. Plain constants with no review data, so
// Client Components can import them without pulling the synthetic dataset
// (features/reviews/mock-data.ts) into the browser bundle. mock-data.ts
// re-exports both, so existing imports keep working.

import { monthRange } from "@/features/reviews/months";
import type { MonthKey } from "@/types/performance";

/**
 * The demo's "current month". A fixed value, never read from the clock, so
 * renders and tests are deterministic. No review is later than this month.
 */
export const MOCK_REFERENCE_MONTH: MonthKey = "2026-12";

/** The 12 months ending at `MOCK_REFERENCE_MONTH`, oldest first. */
export const MOCK_REVIEW_PERIOD: readonly MonthKey[] = monthRange("2026-01", MOCK_REFERENCE_MONTH);
