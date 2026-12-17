import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { getReviewsForEmployee } from "@/features/reviews/mock-data";

import { PerformanceOverview } from "./performance-overview";
import { buildEmployeeOverview } from "./review-history";

const card = (name: string) => screen.getByRole("group", { name });

describe("PerformanceOverview", () => {
  it("shows the six figures for an employee with reviews", () => {
    render(<PerformanceOverview overview={buildEmployeeOverview(getReviewsForEmployee("emp-017"), 12)} />);

    expect(screen.getByRole("heading", { level: 2, name: "Performance overview" })).toBeInTheDocument();
    for (const name of ["Overall average", "Output Quality", "Attendance", "Teamwork"]) {
      expect(card(name)).toHaveTextContent(/[1-5]\.\d/);
    }
    expect(card("Completed reviews")).toHaveTextContent("9");
    expect(card("Completed reviews")).toHaveTextContent("of 12 months");
    expect(card("Latest review")).toHaveTextContent("Dec 2026");
  });

  it("shows dashes, never 0 or NaN, for an employee with no reviews", () => {
    render(<PerformanceOverview overview={buildEmployeeOverview([], 1)} />);

    for (const name of ["Overall average", "Output Quality", "Attendance", "Teamwork", "Latest review"]) {
      expect(card(name)).toHaveTextContent("—");
      expect(card(name)).toHaveTextContent("No reviews yet");
    }
    expect(card("Completed reviews")).toHaveTextContent("0");
    expect(card("Completed reviews")).toHaveTextContent("of 1 month");
    expect(document.body).not.toHaveTextContent("NaN");
  });

  it("uses no score interpretation words", () => {
    render(<PerformanceOverview overview={buildEmployeeOverview(getReviewsForEmployee("emp-004"), 12)} />);

    expect(document.body.textContent).not.toMatch(/excellent|poor|good|bad|strong|weak|exceeds|below/i);
  });
});
