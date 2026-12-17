import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => import("@/test/next-link-mock"));

import { getEmployeeById } from "@/features/employees/mock-data";
import { getReviewsForEmployee } from "@/features/reviews/mock-data";
import type { MonthKey } from "@/types/performance";

import { buildReviewTimeline } from "./review-history";
import { ReviewTimeline } from "./review-timeline";

function renderTimeline(employeeId: string, demoMonths: readonly MonthKey[] = []) {
  const employee = getEmployeeById(employeeId);
  if (!employee) throw new Error(`Missing ${employeeId}`);
  const entries = buildReviewTimeline(employee, getReviewsForEmployee(employeeId));
  return render(
    <>
      <h2 id="history">Monthly review history</h2>
      <ReviewTimeline
        entries={entries}
        employeeId={employeeId}
        demoMonths={new Set(demoMonths)}
        labelledBy="history"
      />
    </>,
  );
}

/** Link by accessible name. The visible text and the screen-reader-only month are separate nodes, so allow any whitespace between words. */
function link(name: string) {
  return screen.getByRole("link", { name: new RegExp(`^${name.replace(/ /g, "\\s+")}$`) });
}

function item(month: string) {
  const heading = screen.getByRole("heading", { level: 3, name: month });
  const li = heading.closest("li");
  if (!li) throw new Error(`No list item for ${month}`);
  return within(li);
}

describe("ReviewTimeline", () => {
  it("is a named ordered list with the newest month first", () => {
    renderTimeline("emp-017");

    const list = screen.getByRole("list", { name: "Monthly review history" });
    expect(list.tagName).toBe("OL");
    const months = within(list)
      .getAllByRole("heading", { level: 3 })
      .map((heading) => heading.textContent);
    expect(months).toHaveLength(12);
    expect(months[0]).toBe("December 2026");
    expect(months[11]).toBe("January 2026");
    expect(months.indexOf("November 2026")).toBeLessThan(months.indexOf("October 2026"));
  });

  it("shows scores, overall and feedback for a reviewed month", () => {
    renderTimeline("emp-001");
    const [first] = getReviewsForEmployee("emp-001").filter((review) => review.month === "2026-12");

    const december = item("December 2026");

    expect(december.getByText("Reviewed")).toBeInTheDocument();
    expect(december.getByText("Overall 5.0")).toBeInTheDocument();
    for (const label of ["Output Quality", "Attendance", "Teamwork"]) {
      expect(december.getByText(label)).toBeInTheDocument();
    }
    expect(december.getByText("Manager feedback")).toBeInTheDocument();
    expect(december.getByText(first.feedback)).toBeInTheDocument();
  });

  it("marks missing months with text, no score and no zero", () => {
    renderTimeline("emp-017");

    for (const month of ["November 2026", "March 2026", "February 2026"]) {
      const entry = item(month);
      expect(entry.getByText("Missing")).toBeInTheDocument();
      expect(entry.getByText(/does not count as a score of zero/)).toBeInTheDocument();
      expect(entry.queryByText(/Overall/)).not.toBeInTheDocument();
      expect(entry.queryByText("Output Quality")).not.toBeInTheDocument();
      expect(entry.queryByText(/ \/ 5/)).not.toBeInTheDocument();
    }
  });

  it("marks the current period without a review as Pending, not Missing", () => {
    renderTimeline("emp-019");

    const december = item("December 2026");
    expect(december.getByText("Pending")).toBeInTheDocument();
    expect(december.queryByText("Missing")).not.toBeInTheDocument();
    expect(december.getByText(/current review period/)).toBeInTheDocument();
    expect(screen.queryByText("Missing")).not.toBeInTheDocument();
  });

  it("links reviewed months to edit and unreviewed months to create, with the month in the name", () => {
    renderTimeline("emp-017");

    expect(link("Edit review for December 2026")).toHaveAttribute(
      "href",
      "/manager/employees/emp-017/review/2026-12",
    );
    expect(link("Create review for November 2026")).toHaveAttribute(
      "href",
      "/manager/employees/emp-017/review/2026-11",
    );
    expect(screen.getAllByRole("link", { name: /^Create review for / })).toHaveLength(3);
    expect(screen.getAllByRole("link", { name: /^Edit review for / })).toHaveLength(9);
  });

  it("labels reviews changed in this demo session", () => {
    renderTimeline("emp-001", ["2026-12"]);

    expect(item("December 2026").getByText("Demo change")).toBeInTheDocument();
    expect(item("November 2026").queryByText("Demo change")).not.toBeInTheDocument();
    expect(screen.getAllByText("Demo change")).toHaveLength(1);
  });

  it("shows an empty state instead of a list when there are no reviews", () => {
    renderTimeline("emp-013");

    expect(screen.getByText("No reviews yet")).toBeInTheDocument();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
    expect(screen.queryByText("NaN")).not.toBeInTheDocument();
  });
});
