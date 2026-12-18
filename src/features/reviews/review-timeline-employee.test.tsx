import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { getEmployeeById } from "@/test/fixtures/employees";
import { MOCK_REVIEW_WINDOW, getReviewsForEmployee } from "@/test/fixtures/reviews";

import { ReviewMonthBadge } from "./review-month-badge";
import { buildReviewTimeline } from "./review-history";
import { ReviewTimeline } from "./review-timeline";

// The employee's own, read-only view of the timeline. (The manager's view is
// covered in review-timeline.test.tsx.)
function renderEmployeeTimeline(employeeId: string) {
  const employee = getEmployeeById(employeeId);
  if (!employee) throw new Error(`Missing ${employeeId}`);
  const entries = buildReviewTimeline(employee, getReviewsForEmployee(employeeId), MOCK_REVIEW_WINDOW);
  return render(
    <>
      <h2 id="history">Manager feedback timeline</h2>
      <ReviewTimeline audience="employee" entries={entries} labelledBy="history" />
    </>,
  );
}

function item(month: string) {
  const li = screen.getByRole("heading", { level: 3, name: month }).closest("li");
  if (!li) throw new Error(`No list item for ${month}`);
  return within(li);
}

describe("ReviewTimeline for the employee", () => {
  it("has no links and no buttons at all: nothing to create or edit", () => {
    const { container } = renderEmployeeTimeline("emp-017");
    expect(screen.queryAllByRole("link")).toEqual([]);
    expect(screen.queryAllByRole("button")).toEqual([]);
    expect(container.querySelector("a")).toBeNull();
    expect(container.textContent).not.toMatch(/Create review|Edit review/);
  });

  it("lists every month, newest first", () => {
    renderEmployeeTimeline("emp-017");
    const months = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(months).toHaveLength(12);
    expect(months[0]).toBe("December 2026");
    expect(months.at(-1)).toBe("January 2026");
  });

  it("shows scores and the manager's feedback for a reviewed month", () => {
    renderEmployeeTimeline("emp-001");
    const december = item("December 2026");
    const review = getReviewsForEmployee("emp-001").find((r) => r.month === "2026-12");
    expect(december.getByText("Reviewed")).toBeInTheDocument();
    expect(december.getByText("Manager feedback")).toBeInTheDocument();
    expect(december.getByText(review?.feedback ?? "")).toBeInTheDocument();
    expect(december.getByText(/Overall \d\.\d/)).toBeInTheDocument();
  });

  it("calls a month without a review 'No review', explains it, and shows no score or feedback", () => {
    renderEmployeeTimeline("emp-017");
    const november = item("November 2026");
    expect(november.getByText("No review")).toBeInTheDocument();
    expect(november.queryByText("Missing")).toBeNull();
    expect(november.getByText(/does not count as a score of zero/)).toBeInTheDocument();
    expect(november.queryByText(/\/ 5/)).toBeNull();
    expect(november.queryByText("Manager feedback")).toBeNull();
  });

  it("tells the employee their current review is not completed yet when it is pending", () => {
    renderEmployeeTimeline("emp-019");
    const december = item("December 2026");
    expect(december.getByText("Pending")).toBeInTheDocument();
    expect(december.getByText(/Your review for December 2026 has not been completed yet/)).toBeInTheDocument();
    expect(december.queryByText("Manager feedback")).toBeNull();
  });

  it("shows an employee-facing empty state, without manager instructions, when there are no reviews", () => {
    const { container } = renderEmployeeTimeline("emp-013");
    expect(screen.getByText("No reviews yet")).toBeInTheDocument();
    expect(screen.getByText(/Your manager has not completed a review yet/)).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/Create the first one|review actions/);
    expect(screen.queryByRole("list")).toBeNull();
  });
});

describe("ReviewMonthBadge wording by audience", () => {
  it("keeps the manager's words by default", () => {
    render(<ReviewMonthBadge status="missing" />);
    expect(screen.getByText("Missing")).toBeInTheDocument();
  });

  it("says 'No review' to the employee, and leaves the other states alone", () => {
    render(
      <>
        <ReviewMonthBadge status="missing" audience="employee" />
        <ReviewMonthBadge status="pending" audience="employee" />
        <ReviewMonthBadge status="reviewed" audience="employee" />
      </>,
    );
    expect(screen.getByText("No review")).toBeInTheDocument();
    expect(screen.getByText("Pending")).toBeInTheDocument();
    expect(screen.getByText("Reviewed")).toBeInTheDocument();
    expect(screen.queryByText("Missing")).toBeNull();
  });
});
