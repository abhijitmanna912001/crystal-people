import { describe, expect, it } from "vitest";

import { MOCK_EMPLOYEES } from "@/test/fixtures/employees";
import { MOCK_REFERENCE_MONTH, MOCK_REVIEWS } from "@/test/fixtures/reviews";
import { overallAverage } from "@/features/reviews/scoring";
import {
  DEFAULT_FILTERS,
  buildTeamRows,
  computeTeamMetrics,
  filterAndSortRows,
  hasActiveFilters,
  listDepartments,
  type TeamFilters,
  type TeamRow,
} from "@/features/reviews/team-overview";

const rows = buildTeamRows(MOCK_EMPLOYEES, MOCK_REVIEWS, MOCK_REFERENCE_MONTH);
const metrics = computeTeamMetrics(MOCK_EMPLOYEES, MOCK_REVIEWS, MOCK_REFERENCE_MONTH);

function row(id: string): TeamRow {
  const found = rows.find((r) => r.id === id);
  if (!found) throw new Error(`No row for ${id}`);
  return found;
}

function filtered(overrides: Partial<TeamFilters>) {
  return filterAndSortRows(rows, { ...DEFAULT_FILTERS, ...overrides });
}

describe("computeTeamMetrics", () => {
  it("counts 20 employees, 17 completed and 3 pending", () => {
    expect(metrics.total).toBe(20);
    expect(metrics.completed).toBe(17);
    expect(metrics.pending).toBe(3);
    expect(metrics.percentComplete).toBe(85);
    expect(metrics.periodReviewCount).toBe(17);
  });

  it("averages the December 2026 reviews only", () => {
    const december = MOCK_REVIEWS.filter((r) => r.month === MOCK_REFERENCE_MONTH);
    expect(december).toHaveLength(17);
    expect(metrics.teamAverage).toBe(overallAverage(december));
    expect(metrics.criterionAverages).not.toBeNull();
    for (const value of Object.values(metrics.criterionAverages!)) {
      expect(value).toBeGreaterThanOrEqual(1);
      expect(value).toBeLessThanOrEqual(5);
    }
  });

  it("returns null averages, not NaN, with no reviews", () => {
    const empty = computeTeamMetrics(MOCK_EMPLOYEES, [], MOCK_REFERENCE_MONTH);
    expect(empty.completed).toBe(0);
    expect(empty.pending).toBe(20);
    expect(empty.percentComplete).toBe(0);
    expect(empty.teamAverage).toBeNull();
    expect(empty.criterionAverages).toBeNull();
  });

  it("handles an empty team without dividing by zero", () => {
    const none = computeTeamMetrics([], [], MOCK_REFERENCE_MONTH);
    expect(none).toMatchObject({ total: 0, completed: 0, pending: 0, percentComplete: 0 });
  });
});

describe("buildTeamRows", () => {
  it("builds one row per employee", () => {
    expect(rows).toHaveLength(20);
  });

  it("marks exactly emp-013, emp-014 and emp-019 as pending", () => {
    expect(rows.filter((r) => r.status === "pending").map((r) => r.id)).toEqual([
      "emp-013",
      "emp-014",
      "emp-019",
    ]);
  });

  it("gives emp-019 a score and a last review of November 2026", () => {
    const sven = row("emp-019");
    expect(sven.status).toBe("pending");
    expect(sven.lastReviewMonth).toBe("2026-11");
    expect(sven.overall).not.toBeNull();
    expect(sven.reviewCount).toBe(11);
  });

  it("gives employees with no reviews null scores and no last review", () => {
    for (const id of ["emp-013", "emp-014"]) {
      expect(row(id)).toMatchObject({
        overall: null,
        outputQuality: null,
        attendance: null,
        teamwork: null,
        lastReviewMonth: null,
        reviewCount: 0,
        status: "pending",
      });
    }
  });

  it("scores from all reviews, not only the period", () => {
    const own = MOCK_REVIEWS.filter((r) => r.employeeId === "emp-001");
    expect(row("emp-001").overall).toBe(overallAverage(own));
    expect(row("emp-001").reviewCount).toBe(12);
  });

  it("never produces NaN or zero scores", () => {
    for (const r of rows) {
      for (const value of [r.overall, r.outputQuality, r.attendance, r.teamwork]) {
        if (value !== null) {
          expect(Number.isNaN(value)).toBe(false);
          expect(value).toBeGreaterThanOrEqual(1);
        }
      }
    }
  });

  it("ignores reviews after the period", () => {
    const earlier = buildTeamRows(MOCK_EMPLOYEES, MOCK_REVIEWS, "2026-06");
    const amara = earlier.find((r) => r.id === "emp-001")!;
    expect(amara.reviewCount).toBe(6);
    expect(amara.lastReviewMonth).toBe("2026-06");
  });

  it("carries no email or feedback", () => {
    for (const r of rows) {
      expect(Object.keys(r).sort()).toEqual(
        [
          "attendance",
          "department",
          "id",
          "jobTitle",
          "lastReviewMonth",
          "name",
          "outputQuality",
          "overall",
          "reviewCount",
          "status",
          "teamwork",
        ].sort(),
      );
    }
  });
});

describe("filterAndSortRows", () => {
  it("sorts by name A to Z by default and does not mutate the input", () => {
    const before = rows.map((r) => r.id);
    const result = filtered({});
    expect(result).toHaveLength(20);
    expect(result[0].name).toBe("Amara Okafor");
    expect(rows.map((r) => r.id)).toEqual(before);
  });

  it("sorts by name Z to A", () => {
    const result = filtered({ sort: "name-desc" });
    expect(result[0].name).toBe("Tessa Whitaker");
  });

  it("searches names case-insensitively with trimmed input", () => {
    expect(filtered({ query: "  AMARA " }).map((r) => r.id)).toEqual(["emp-001"]);
    expect(filtered({ query: "o" }).length).toBeGreaterThan(1);
  });

  it("does not search by job title or email", () => {
    expect(filtered({ query: "engineer" })).toHaveLength(0);
    expect(filtered({ query: "example.com" })).toHaveLength(0);
  });

  it("filters by department", () => {
    const design = filtered({ department: "Design" });
    expect(design.map((r) => r.id).sort()).toEqual(["emp-003", "emp-008", "emp-013", "emp-019"]);
  });

  it("filters by status", () => {
    expect(filtered({ status: "pending" })).toHaveLength(3);
    expect(filtered({ status: "completed" })).toHaveLength(17);
  });

  it("combines search, department and status with AND", () => {
    expect(filtered({ query: "sven", department: "Design", status: "pending" })).toHaveLength(1);
    expect(filtered({ query: "sven", department: "Design", status: "completed" })).toHaveLength(0);
    expect(filtered({ query: "sven", department: "Finance" })).toHaveLength(0);
  });

  it("sorts by score, high to low, with unscored rows last", () => {
    const result = filtered({ sort: "score-desc" });
    const scored = result.filter((r) => r.overall !== null);
    expect(scored).toHaveLength(18);
    for (let i = 1; i < scored.length; i += 1) {
      expect(scored[i - 1].overall!).toBeGreaterThanOrEqual(scored[i].overall!);
    }
    expect(result.slice(-2).map((r) => r.id)).toEqual(["emp-013", "emp-014"]);
  });

  it("sorts by score, low to high, still with unscored rows last", () => {
    const result = filtered({ sort: "score-asc" });
    const scored = result.filter((r) => r.overall !== null);
    for (let i = 1; i < scored.length; i += 1) {
      expect(scored[i - 1].overall!).toBeLessThanOrEqual(scored[i].overall!);
    }
    expect(result.slice(-2).map((r) => r.id)).toEqual(["emp-013", "emp-014"]);
  });

  it("breaks score ties by name", () => {
    const result = filtered({ sort: "score-desc" });
    for (let i = 1; i < result.length; i += 1) {
      const [a, b] = [result[i - 1], result[i]];
      if (a.overall !== null && a.overall === b.overall) {
        expect(a.name.localeCompare(b.name, "en")).toBeLessThanOrEqual(0);
      }
    }
  });

  it("returns an empty list for no matches and for empty input", () => {
    expect(filtered({ query: "zzz" })).toEqual([]);
    expect(filterAndSortRows([], DEFAULT_FILTERS)).toEqual([]);
  });
});

describe("hasActiveFilters", () => {
  it("is false for the defaults and for sorting alone", () => {
    expect(hasActiveFilters(DEFAULT_FILTERS)).toBe(false);
    expect(hasActiveFilters({ ...DEFAULT_FILTERS, sort: "score-desc" })).toBe(false);
    expect(hasActiveFilters({ ...DEFAULT_FILTERS, query: "   " })).toBe(false);
  });

  it("is true for a search, department or status", () => {
    expect(hasActiveFilters({ ...DEFAULT_FILTERS, query: "a" })).toBe(true);
    expect(hasActiveFilters({ ...DEFAULT_FILTERS, department: "Design" })).toBe(true);
    expect(hasActiveFilters({ ...DEFAULT_FILTERS, status: "pending" })).toBe(true);
  });
});

describe("TeamMember input", () => {
  it("gives the same rows and metrics when employees carry only the dashboard fields", () => {
    const members = MOCK_EMPLOYEES.map(({ id, name, jobTitle, department }) => ({
      id,
      name,
      jobTitle,
      department,
    }));

    expect(buildTeamRows(members, MOCK_REVIEWS, MOCK_REFERENCE_MONTH)).toEqual(rows);
    expect(computeTeamMetrics(members, MOCK_REVIEWS, MOCK_REFERENCE_MONTH)).toEqual(metrics);
  });
});

describe("listDepartments", () => {
  it("lists each department once, alphabetically", () => {
    expect(listDepartments(MOCK_EMPLOYEES)).toEqual([
      "Customer Success",
      "Design",
      "Engineering",
      "Finance",
      "Operations",
    ]);
  });

  it("does not depend on the order of the team", () => {
    const reversed = [...MOCK_EMPLOYEES].reverse();
    expect(listDepartments(reversed)).toEqual(listDepartments(MOCK_EMPLOYEES));
  });

  it("is empty for an empty team and does not modify its input", () => {
    expect(listDepartments([])).toEqual([]);
    const input = [{ department: "B" }, { department: "A" }];
    listDepartments(input);
    expect(input.map((m) => m.department)).toEqual(["B", "A"]);
  });
});
