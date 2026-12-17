// Domain types for monthly performance reviews.
//
// Phase 1 is UI-only and uses synthetic data, but these types describe the
// shape the real data will have later, so screens built now keep working when
// the data source changes.

/** A criterion score. Integers 1 (lowest) to 5 (highest). */
export type Score = 1 | 2 | 3 | 4 | 5;

/** The three criteria every review scores. */
export const CRITERIA = ["outputQuality", "attendance", "teamwork"] as const;

export type Criterion = (typeof CRITERIA)[number];

/** Display names for the criteria. */
export const CRITERION_LABELS: Readonly<Record<Criterion, string>> = {
  outputQuality: "Output Quality",
  attendance: "Attendance",
  teamwork: "Teamwork",
};

export type CriterionScores = Record<Criterion, Score>;

/**
 * A calendar month in "YYYY-MM" form, for example "2026-06".
 *
 * The type only checks the rough shape at compile time. Use `isMonthKey` or
 * `parseMonthKey` from `features/reviews/months` to validate untrusted text.
 */
export type MonthKey = `${number}-${number}`;

export type Employee = {
  id: string;
  name: string;
  email: string;
  department: string;
  jobTitle: string;
  /** First month the employee works at the company. */
  startMonth: MonthKey;
};

/**
 * One manager review of one employee for one month.
 * A review is identified by `employeeId` + `month`: there is at most one per pair.
 */
export type Review = {
  id: string;
  employeeId: string;
  month: MonthKey;
  scores: CriterionScores;
  feedback: string;
};
