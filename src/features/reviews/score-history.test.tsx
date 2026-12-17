import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { getEmployeeById } from "@/test/fixtures/employees";
import { MOCK_REVIEW_WINDOW, getReviewsForEmployee } from "@/test/fixtures/reviews";

import { buildScoreHistory, overallChange } from "./performance-history";
import { buildReviewTimeline } from "./review-history";
import { ScoreHistory } from "./score-history";

function renderFor(employeeId: string) {
  const employee = getEmployeeById(employeeId);
  if (!employee) throw new Error(`Missing ${employeeId}`);
  const reviews = getReviewsForEmployee(employeeId);
  const points = buildScoreHistory(buildReviewTimeline(employee, reviews, MOCK_REVIEW_WINDOW));
  return render(<ScoreHistory points={points} change={overallChange(reviews)} />);
}

describe("ScoreHistory with a full year (emp-001)", () => {
  it("is a named section with an image-role chart that has a title and a description", () => {
    renderFor("emp-001");
    expect(screen.getByRole("heading", { level: 2, name: "Score history" })).toBeInTheDocument();
    const chart = screen.getByRole("img", { name: /Overall average score by month, out of 5/ });
    expect(chart).toHaveAccessibleDescription(/12 of 12 months have a review/);
    expect(chart).toHaveAccessibleDescription(/table below the chart/);
  });

  it("draws one dot per reviewed month and one line, with no missing markers", () => {
    const { container } = renderFor("emp-001");
    expect(container.querySelectorAll('[data-status="reviewed"][data-month]')).toHaveLength(12);
    expect(container.querySelectorAll("path[data-segment]")).toHaveLength(1);
    expect(container.querySelectorAll('[data-status="missing"][data-month]')).toHaveLength(0);
  });

  it("puts the chart in a named, keyboard-reachable scroll region", () => {
    renderFor("emp-001");
    const region = screen.getByRole("group", { name: /Score history chart/ });
    expect(region).toHaveAttribute("tabindex", "0");
  });

  it("offers the same data as a table with one row per month, newest first", () => {
    renderFor("emp-001");
    const table = screen.getByRole("table", { name: /Monthly scores, out of 5/ });
    const rows = within(table).getAllByRole("row");
    expect(rows).toHaveLength(13); // header + 12 months
    expect(within(rows[1]).getByRole("rowheader")).toHaveTextContent("December 2026");
    expect(within(table).getAllByRole("columnheader").map((c) => c.textContent)).toEqual([
      "Month",
      "Status",
      "Overall average",
      "Output Quality",
      "Attendance",
      "Teamwork",
    ]);
  });

  it("states the change from the previous month in neutral words", () => {
    renderFor("emp-001");
    expect(screen.getByText(/December 2026:/)).toBeInTheDocument();
    expect(screen.getByText(/compared with November 2026/)).toBeInTheDocument();
  });
});

describe("ScoreHistory with gaps (emp-017: February, March and November have no review)", () => {
  it("marks each missing month, gives it no dot, and never shows a zero", () => {
    const { container } = renderFor("emp-017");
    expect(container.querySelectorAll('[data-status="missing"][data-month]')).toHaveLength(3);
    expect(container.querySelectorAll('[data-status="reviewed"][data-month]')).toHaveLength(9);
    expect(screen.getByRole("img", { name: /Overall average score by month/ })).toHaveAccessibleDescription(
      /9 of 12 months have a review\. 3 months have no review and are marked, not scored\./,
    );
    expect(container.querySelector("svg")?.textContent).not.toMatch(/(^|\s)0(\.0)?(\s|$)/);
  });

  it("breaks the line at the gaps instead of joining across them", () => {
    const { container } = renderFor("emp-017");
    // January alone, April to October, and December alone: one line of 7 months.
    expect(container.querySelectorAll("path[data-segment]")).toHaveLength(1);
  });

  it("the table says 'No review' for those months, in every score cell", () => {
    renderFor("emp-017");
    const table = screen.getByRole("table");
    const february = within(table).getByRole("rowheader", { name: "February 2026" }).closest("tr");
    expect(february).not.toBeNull();
    const cells = within(february as HTMLElement).getAllByRole("cell");
    expect(cells[0]).toHaveTextContent("No review"); // status
    for (const cell of cells.slice(1)) expect(cell).toHaveTextContent("No review");
    expect(february).toHaveTextContent(/^February 2026/);
    expect(february?.textContent ?? "").not.toMatch(/\b0\b/);
  });

  it("says there is no comparison, because the previous month has no review", () => {
    renderFor("emp-017");
    expect(screen.getByText("No comparison: November 2026 has no review.")).toBeInTheDocument();
  });
});

describe("ScoreHistory when the current period is pending (emp-019)", () => {
  it("marks the pending month differently from a missing one", () => {
    const { container } = renderFor("emp-019");
    expect(container.querySelectorAll('[data-status="pending"][data-month="2026-12"]')).toHaveLength(1);
    expect(container.querySelectorAll('[data-status="missing"][data-month]')).toHaveLength(0);
    expect(within(screen.getByRole("table")).getByRole("rowheader", { name: "December 2026" }).closest("tr")).toHaveTextContent(
      "Pending",
    );
  });
});

describe("ScoreHistory with no reviews (emp-013)", () => {
  it("shows an empty state instead of an empty chart", () => {
    const { container } = renderFor("emp-013");
    expect(screen.getByText("No scores yet")).toBeInTheDocument();
    expect(container.querySelector("svg")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
    expect(container.textContent).not.toMatch(/NaN/);
  });
});

describe("ScoreHistory key", () => {
  it("explains all three marker shapes in words", () => {
    renderFor("emp-017");
    const key = screen.getByRole("list", { name: "Chart key" });
    expect(within(key).getByText("Reviewed month")).toBeInTheDocument();
    expect(within(key).getByText("No review (not scored)")).toBeInTheDocument();
    expect(within(key).getByText("Pending (current period)")).toBeInTheDocument();
  });
});
