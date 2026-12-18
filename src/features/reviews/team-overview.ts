// Pure transforms from synthetic employees and reviews to the manager
// dashboard's rows and metrics. No I/O, no clock, no module-level state.

import {
  criterionAverages,
  overallAverage,
} from "@/features/reviews/scoring";
import { compareMonths } from "@/features/reviews/months";
import type {
  Criterion,
  Employee,
  MonthKey,
  Review,
} from "@/types/performance";

export type ReviewStatus = "completed" | "pending";

/**
 * The employee fields the dashboard uses. Callers pass this instead of a full
 * `Employee`, so a Client Component can receive it without email or start month.
 */
export type TeamMember = Pick<Employee, "id" | "name" | "jobTitle" | "department">;

/** The distinct departments of the team, alphabetical, for the filter. */
export function listDepartments(members: readonly Pick<TeamMember, "department">[]): string[] {
  return [...new Set(members.map((member) => member.department))].sort((a, b) => a.localeCompare(b, "en"));
}

/**
 * One dashboard table row. Plain serializable data, safe to pass to a Client
 * Component. It deliberately has no email and no feedback text.
 *
 * Scores are averages over ALL of the employee's reviews through the period
 * (`null` when the employee has none). `status` only looks at the period.
 */
export type TeamRow = {
  id: string;
  name: string;
  jobTitle: string;
  department: string;
  overall: number | null;
  outputQuality: number | null;
  attendance: number | null;
  teamwork: number | null;
  status: ReviewStatus;
  /** Month of the employee's latest review, or `null` when there is none. */
  lastReviewMonth: MonthKey | null;
  reviewCount: number;
};

export type TeamMetrics = {
  total: number;
  completed: number;
  pending: number;
  /** Whole percent of employees with a review for the period. 0 when total is 0. */
  percentComplete: number;
  /** Average of every score in the period's reviews. `null` when there are none. */
  teamAverage: number | null;
  /** Number of reviews behind `teamAverage` and `criterionAverages`. */
  periodReviewCount: number;
  criterionAverages: Record<Criterion, number> | null;
};

/** Reviews dated after the period are ignored, so the result matches that month. */
function reviewsThrough(reviews: readonly Review[], period: MonthKey): Review[] {
  return reviews.filter((review) => compareMonths(review.month, period) <= 0);
}

function groupByEmployee(reviews: readonly Review[]): Map<string, Review[]> {
  const groups = new Map<string, Review[]>();
  for (const review of reviews) {
    const list = groups.get(review.employeeId);
    if (list) list.push(review);
    else groups.set(review.employeeId, [review]);
  }
  return groups;
}

export function buildTeamRows(
  employees: readonly TeamMember[],
  reviews: readonly Review[],
  period: MonthKey,
): TeamRow[] {
  const groups = groupByEmployee(reviewsThrough(reviews, period));

  return employees.map((employee) => {
    const own = groups.get(employee.id) ?? [];
    const byCriterion = criterionAverages(own);
    const latest = own.reduce<MonthKey | null>(
      (best, review) =>
        best === null || compareMonths(review.month, best) > 0 ? review.month : best,
      null,
    );

    return {
      id: employee.id,
      name: employee.name,
      jobTitle: employee.jobTitle,
      department: employee.department,
      overall: overallAverage(own),
      outputQuality: byCriterion?.outputQuality ?? null,
      attendance: byCriterion?.attendance ?? null,
      teamwork: byCriterion?.teamwork ?? null,
      status: own.some((review) => review.month === period) ? "completed" : "pending",
      lastReviewMonth: latest,
      reviewCount: own.length,
    };
  });
}

export function computeTeamMetrics(
  employees: readonly TeamMember[],
  reviews: readonly Review[],
  period: MonthKey,
): TeamMetrics {
  const employeeIds = new Set(employees.map((employee) => employee.id));
  const periodReviews = reviews.filter(
    (review) => review.month === period && employeeIds.has(review.employeeId),
  );
  const reviewedIds = new Set(periodReviews.map((review) => review.employeeId));

  const total = employees.length;
  const completed = reviewedIds.size;

  return {
    total,
    completed,
    pending: total - completed,
    percentComplete: total === 0 ? 0 : Math.round((completed / total) * 100),
    teamAverage: overallAverage(periodReviews),
    periodReviewCount: periodReviews.length,
    criterionAverages: criterionAverages(periodReviews),
  };
}

// ---- Search, filter, sort -------------------------------------------------

export const SORT_OPTIONS = ["name-asc", "name-desc", "score-desc", "score-asc"] as const;
export type SortOption = (typeof SORT_OPTIONS)[number];

export const SORT_LABELS: Readonly<Record<SortOption, string>> = {
  "name-asc": "Name A–Z",
  "name-desc": "Name Z–A",
  "score-desc": "Score high to low",
  "score-asc": "Score low to high",
};

export type TeamFilters = {
  /** Matched against the name, ignoring case and surrounding spaces. */
  query: string;
  /** A department name, or "all". */
  department: string;
  status: ReviewStatus | "all";
  sort: SortOption;
};

export const DEFAULT_FILTERS: TeamFilters = {
  query: "",
  department: "all",
  status: "all",
  sort: "name-asc",
};

/** True when any search or filter narrows the list (sorting does not count). */
export function hasActiveFilters(filters: TeamFilters): boolean {
  return (
    filters.query.trim() !== "" || filters.department !== "all" || filters.status !== "all"
  );
}

function byName(a: TeamRow, b: TeamRow): number {
  return a.name.localeCompare(b.name, "en");
}

/** Returns a new, filtered and sorted array. Rows without a score sort last. */
export function filterAndSortRows(
  rows: readonly TeamRow[],
  filters: TeamFilters,
): TeamRow[] {
  const query = filters.query.trim().toLowerCase();

  const matches = rows.filter(
    (row) =>
      (query === "" || row.name.toLowerCase().includes(query)) &&
      (filters.department === "all" || row.department === filters.department) &&
      (filters.status === "all" || row.status === filters.status),
  );

  return matches.sort((a, b) => {
    switch (filters.sort) {
      case "name-desc":
        return byName(b, a);
      case "score-desc":
      case "score-asc": {
        if (a.overall === null && b.overall === null) return byName(a, b);
        if (a.overall === null) return 1;
        if (b.overall === null) return -1;
        const difference =
          filters.sort === "score-desc" ? b.overall - a.overall : a.overall - b.overall;
        return difference !== 0 ? difference : byName(a, b);
      }
      default:
        return byName(a, b);
    }
  });
}
