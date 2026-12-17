// TEST FIXTURES. SYNTHETIC DATA. Application code must never import this file
// (an ESLint rule and a guard test enforce it): the app reads reviews from the
// database. These reviews describe invented people (see ./employees) and carry
// no real performance information. They are kept for unit tests, and as the
// reference that supabase/seed.sql was generated from.
//
// Scores are written as compact [Output Quality, Attendance, Teamwork] rows.
// Each row is typed `ScoreRow`, so a value outside 1-5 fails the typecheck.
// Review text is neutral placeholder copy picked by a deterministic seed, so
// the data is identical on every run and in every test.

import { compareMonths, monthRange, nextMonth } from "@/features/reviews/months";
import type { ReviewWindowConfig } from "@/features/reviews/review-rules";
import {
  type CriterionScores,
  type MonthKey,
  type Review,
  type Score,
} from "@/types/performance";

/** The fixtures' "current month". A fixed value, never read from the clock. */
export const MOCK_REFERENCE_MONTH: MonthKey = "2026-12";

/** The 12 months ending at `MOCK_REFERENCE_MONTH`, oldest first. */
export const MOCK_REVIEW_PERIOD: readonly MonthKey[] = monthRange("2026-01", MOCK_REFERENCE_MONTH);

/**
 * The review window the fixtures (and the seed) were built for: January to
 * December 2026. Tests pass it wherever the app would pass the window it reads
 * from the database.
 */
export const MOCK_REVIEW_WINDOW: ReviewWindowConfig = {
  periodStart: MOCK_REVIEW_PERIOD[0],
  referenceMonth: MOCK_REFERENCE_MONTH,
};

/** [Output Quality, Attendance, Teamwork] */
type ScoreRow = readonly [Score, Score, Score];

type ReviewSeries = {
  employeeId: string;
  /** Month of the first row. */
  from: MonthKey;
  /** Months with no review. Creates gaps in the history. */
  skip?: readonly MonthKey[];
  /** One row per reviewed month, oldest first. */
  rows: readonly ScoreRow[];
};

// ---- Feedback text --------------------------------------------------------

// The text is neutral placeholder copy. It is NOT derived from the scores and
// makes no judgment about performance, because the project defines no score
// rubric. Only a deterministic seed (employee number and month position)
// decides which sentences appear and how long the text is.
const SHORT_NOTES = [
  "Discussed this month's work.",
  "Reviewed this month's tasks.",
  "Covered this month's priorities.",
  "Sample feedback for the month.",
] as const;

const OPENERS = [
  "Notes from this month's review.",
  "Here is the feedback for the month.",
  "Summary of this month's conversation.",
] as const;

const DETAIL_SENTENCES = [
  "We went through the tasks and projects that were active this month.",
  "We talked about the priorities that are coming up next month.",
  "We looked at the goals that were set at the start of the period.",
  "We discussed how the workload was shared across the team.",
] as const;

const CLOSING = "This is placeholder text for the synthetic demo.";

/**
 * Builds placeholder feedback from `seed` alone. The text length varies from
 * one short sentence to four sentences.
 */
function buildFeedback(seed: number): string {
  const detail = Math.floor(seed / 3) % 3; // 0 short, 1 medium, 2 long
  if (detail === 0) return SHORT_NOTES[seed % SHORT_NOTES.length];

  const opener = OPENERS[seed % OPENERS.length];
  const first = DETAIL_SENTENCES[seed % DETAIL_SENTENCES.length];
  if (detail === 1) return `${opener} ${first}`;

  const second = DETAIL_SENTENCES[(seed + 1) % DETAIL_SENTENCES.length];
  return `${opener} ${first} ${second} ${CLOSING}`;
}

// ---- Series to reviews ----------------------------------------------------

function buildReviews(series: ReviewSeries): Review[] {
  const employeeNumber = Number(series.employeeId.replace("emp-", ""));
  const skipped = new Set<MonthKey>(series.skip ?? []);
  const reviews: Review[] = [];
  let month = series.from;

  for (const [index, row] of series.rows.entries()) {
    while (skipped.has(month)) month = nextMonth(month);

    const scores: CriterionScores = {
      outputQuality: row[0],
      attendance: row[1],
      teamwork: row[2],
    };
    reviews.push({
      id: `rev-${series.employeeId}-${month}`,
      employeeId: series.employeeId,
      month,
      scores,
      feedback: buildFeedback(employeeNumber * 13 + index * 5),
    });
    month = nextMonth(month);
  }
  return reviews;
}

// ---- Score tables ---------------------------------------------------------

const SERIES: readonly ReviewSeries[] = [
  // Full 12-month histories (2026-01 to 2026-12)
  {
    // Rising
    employeeId: "emp-001",
    from: "2026-01",
    rows: [
      [3, 4, 3], [3, 4, 3], [3, 4, 4], [4, 4, 4], [4, 5, 4], [4, 4, 4],
      [4, 5, 4], [4, 5, 5], [5, 5, 4], [4, 5, 5], [5, 5, 5], [5, 5, 5],
    ],
  },
  {
    // Falling
    employeeId: "emp-002",
    from: "2026-01",
    rows: [
      [5, 5, 4], [5, 4, 4], [4, 5, 4], [4, 4, 4], [4, 4, 3], [3, 4, 3],
      [3, 3, 3], [3, 3, 2], [3, 3, 3], [2, 3, 2], [2, 3, 2], [2, 2, 3],
    ],
  },
  {
    // Flat, high scores
    employeeId: "emp-003",
    from: "2026-01",
    rows: [
      [4, 4, 4], [4, 5, 4], [4, 4, 4], [5, 4, 4], [4, 4, 4], [4, 4, 5],
      [4, 4, 4], [4, 5, 4], [4, 4, 4], [5, 4, 4], [4, 4, 4], [4, 4, 4],
    ],
  },
  {
    // Volatile
    employeeId: "emp-004",
    from: "2026-01",
    rows: [
      [2, 5, 3], [4, 3, 5], [3, 2, 4], [5, 4, 2], [2, 3, 3], [4, 5, 4],
      [3, 2, 3], [5, 5, 2], [2, 4, 4], [4, 3, 3], [3, 5, 5], [4, 2, 3],
    ],
  },
  {
    // Flat, mid-range scores
    employeeId: "emp-005",
    from: "2026-01",
    rows: [
      [3, 4, 3], [3, 3, 4], [3, 4, 3], [4, 3, 3], [3, 3, 3], [3, 4, 3],
      [3, 3, 4], [3, 3, 3], [4, 3, 3], [3, 4, 3], [3, 3, 3], [3, 3, 4],
    ],
  },
  {
    // Slow rise with a dip
    employeeId: "emp-006",
    from: "2026-01",
    rows: [
      [2, 3, 2], [2, 3, 3], [3, 3, 3], [3, 3, 2], [3, 4, 3], [3, 4, 3],
      [4, 4, 3], [3, 4, 4], [4, 4, 4], [4, 5, 4], [4, 4, 4], [5, 5, 4],
    ],
  },

  // Partial histories, from the start month
  {
    // Rising from low (9 months)
    employeeId: "emp-007",
    from: "2026-04",
    rows: [
      [2, 3, 3], [3, 3, 3], [3, 3, 4], [3, 4, 4], [4, 3, 4], [4, 4, 4],
      [4, 4, 5], [4, 5, 4], [5, 4, 5],
    ],
  },
  {
    // Flat, high scores (8 months)
    employeeId: "emp-008",
    from: "2026-05",
    rows: [
      [4, 4, 5], [4, 5, 4], [5, 4, 4], [4, 4, 4], [5, 5, 4], [4, 4, 5],
      [4, 5, 5], [5, 4, 4],
    ],
  },
  {
    // Falling (6 months)
    employeeId: "emp-009",
    from: "2026-07",
    rows: [[4, 4, 4], [4, 4, 3], [3, 4, 3], [3, 3, 3], [2, 3, 3], [2, 2, 3]],
  },
  {
    // Volatile (10 months)
    employeeId: "emp-010",
    from: "2026-03",
    rows: [
      [3, 5, 2], [4, 3, 4], [2, 4, 3], [5, 3, 4], [3, 2, 5], [4, 4, 2],
      [3, 5, 4], [5, 3, 3], [2, 4, 5], [4, 3, 3],
    ],
  },
  {
    // Rising (5 months)
    employeeId: "emp-011",
    from: "2026-08",
    rows: [[2, 3, 2], [3, 3, 3], [3, 4, 3], [4, 4, 4], [4, 4, 5]],
  },
  {
    // Flat, low scores (4 months)
    employeeId: "emp-012",
    from: "2026-09",
    rows: [[2, 3, 2], [2, 2, 3], [3, 2, 2], [2, 3, 2]],
  },

  // emp-013 and emp-014 have no reviews yet.

  // Histories with gaps
  {
    // Missing 2026-04 and 2026-07
    employeeId: "emp-015",
    from: "2026-01",
    skip: ["2026-04", "2026-07"],
    rows: [
      [4, 4, 4], [4, 5, 4], [3, 4, 4], [3, 4, 3], [3, 3, 3], [3, 4, 3],
      [4, 4, 3], [4, 4, 4], [4, 5, 4], [5, 4, 5],
    ],
  },
  {
    // Missing 2026-06 and 2026-09
    employeeId: "emp-016",
    from: "2026-03",
    skip: ["2026-06", "2026-09"],
    rows: [
      [3, 2, 3], [3, 3, 3], [4, 3, 3], [4, 4, 3], [4, 4, 4], [3, 4, 4],
      [4, 4, 4], [5, 4, 4],
    ],
  },
  {
    // Missing 2026-02, 2026-03 and 2026-11
    employeeId: "emp-017",
    from: "2026-01",
    skip: ["2026-02", "2026-03", "2026-11"],
    rows: [
      [3, 3, 3], [3, 3, 2], [2, 3, 3], [3, 3, 3], [3, 4, 3], [3, 4, 4],
      [4, 4, 3], [4, 4, 4], [4, 5, 4],
    ],
  },
  {
    // Missing 2026-07
    employeeId: "emp-018",
    from: "2026-05",
    skip: ["2026-07"],
    rows: [
      [5, 4, 5], [4, 4, 5], [4, 5, 4], [4, 4, 4], [5, 4, 4], [4, 5, 5],
      [5, 5, 4],
    ],
  },

  {
    // Long history, December 2026 review still pending (not a gap)
    employeeId: "emp-019",
    from: "2026-01",
    rows: [
      [3, 3, 4], [4, 3, 4], [3, 4, 3], [4, 4, 4], [4, 3, 4], [4, 4, 4],
      [4, 4, 5], [4, 5, 4], [4, 4, 4], [5, 4, 4], [4, 4, 5],
    ],
  },
  {
    // Missing 2026-09
    employeeId: "emp-020",
    from: "2026-07",
    skip: ["2026-09"],
    rows: [[3, 3, 3], [3, 4, 3], [4, 3, 4], [3, 3, 4], [4, 4, 4]],
  },
];

/** All synthetic reviews, grouped by employee and ordered oldest first within each. */
export const MOCK_REVIEWS: readonly Review[] = SERIES.flatMap(buildReviews);

/** An employee's reviews, oldest month first. Empty when there are none. */
export function getReviewsForEmployee(employeeId: string): Review[] {
  return MOCK_REVIEWS.filter((review) => review.employeeId === employeeId).sort(
    (a, b) => compareMonths(a.month, b.month),
  );
}
