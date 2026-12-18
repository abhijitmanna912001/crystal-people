import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { getEmployeeById } from "@/test/fixtures/employees";
import { MOCK_REVIEW_WINDOW, getReviewsForEmployee } from "@/test/fixtures/reviews";

import { CriterionPerformance } from "./criterion-performance";
import { buildCriterionPerformance, buildScoreHistory } from "./performance-history";
import { buildReviewTimeline } from "./review-history";

function renderFor(employeeId: string) {
  const employee = getEmployeeById(employeeId);
  if (!employee) throw new Error(`Missing ${employeeId}`);
  const reviews = getReviewsForEmployee(employeeId);
  const history = buildScoreHistory(buildReviewTimeline(employee, reviews, MOCK_REVIEW_WINDOW));
  return render(<CriterionPerformance criteria={buildCriterionPerformance(reviews, history)} />);
}

const card = (name: string) => screen.getByRole("group", { name });

describe("CriterionPerformance", () => {
  it("has a section heading and one named card per criterion", () => {
    renderFor("emp-001");
    expect(screen.getByRole("heading", { level: 2, name: "Criterion performance" })).toBeInTheDocument();
    for (const name of ["Output Quality", "Attendance", "Teamwork"]) {
      expect(within(card(name)).getByRole("heading", { level: 3, name })).toBeInTheDocument();
    }
  });

  it("shows the average, the newest score and the neutral change", () => {
    renderFor("emp-001");
    const quality = within(card("Output Quality"));
    expect(quality.getByText("Average, out of 5")).toBeInTheDocument();
    expect(quality.getByText(/in December 2026/)).toBeInTheDocument();
    expect(quality.getByText(/compared with November 2026\./)).toBeInTheDocument();
  });

  it("gives every month a readable cell: list name, and a spoken value per month", () => {
    renderFor("emp-001");
    const strip = within(card("Teamwork")).getByRole("list", { name: "Teamwork by month" });
    const items = within(strip).getAllByRole("listitem");
    expect(items).toHaveLength(12);
    expect(items[0]).toHaveTextContent(/^January 2026: \d out of 5/);
  });

  it("reads a missing month out as 'no review', never as a score, and does not compare across it", () => {
    renderFor("emp-017");
    const strip = within(card("Output Quality")).getByRole("list", { name: "Output Quality by month" });
    const february = within(strip).getAllByRole("listitem")[1];
    expect(february).toHaveAttribute("data-status", "missing");
    expect(february).toHaveTextContent("February 2026: no review");
    expect(february.textContent).not.toMatch(/out of 5/);
    expect(within(card("Output Quality")).getByText("No comparison: November 2026 has no review.")).toBeInTheDocument();
  });

  it("reads the pending month out as pending", () => {
    renderFor("emp-019");
    const strip = within(card("Attendance")).getByRole("list", { name: "Attendance by month" });
    const december = within(strip).getAllByRole("listitem").at(-1) as HTMLElement;
    expect(december).toHaveAttribute("data-status", "pending");
    expect(december).toHaveTextContent("December 2026: review pending");
  });

  it("shows a dash and 'No reviews yet', never 0 or NaN, with no reviews", () => {
    const { container } = renderFor("emp-013");
    for (const name of ["Output Quality", "Attendance", "Teamwork"]) {
      expect(within(card(name)).getByText("No reviews yet")).toBeInTheDocument();
      expect(within(card(name)).getByText("No data")).toBeInTheDocument();
    }
    expect(container.textContent).not.toMatch(/NaN|\b0\.0\b/);
  });

  it("sizes the strip to the employee's months (a mid-year joiner has 9)", () => {
    renderFor("emp-007");
    const strip = within(card("Teamwork")).getByRole("list", { name: "Teamwork by month" });
    expect(within(strip).getAllByRole("listitem")).toHaveLength(9);
    expect(strip.style.gridTemplateColumns).toMatch(/^repeat\(9, minmax\(0(px)?, 1fr\)\)$/);
  });
});
