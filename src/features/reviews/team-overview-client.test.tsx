import { render, screen, within } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => import("@/test/next-link-mock"));

import { DEPARTMENTS, MOCK_EMPLOYEES } from "@/test/fixtures/employees";
import { MOCK_REFERENCE_MONTH, MOCK_REVIEWS } from "@/test/fixtures/reviews";
import type { Review } from "@/types/performance";

import { TeamOverviewClient } from "./team-overview-client";

// Radix Select needs a few browser APIs that jsdom lacks (same shims as employee-table.test).
beforeAll(() => {
  Object.assign(window.HTMLElement.prototype, {
    hasPointerCapture: () => false,
    setPointerCapture: () => {},
    releasePointerCapture: () => {},
    scrollIntoView: () => {},
  });
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

// The same reduced data the server section sends to the browser. The synthetic
// data is only a convenient fixture for "rows read from the database".
const members = MOCK_EMPLOYEES.map(({ id, name, jobTitle, department }) => ({ id, name, jobTitle, department }));
const baseReviews = MOCK_REVIEWS.map((review) => ({ ...review, feedback: "" }));

const dashboard = (reviews: readonly Review[] = baseReviews) => (
  <TeamOverviewClient
    members={members}
    reviews={reviews}
    departments={DEPARTMENTS}
    period={MOCK_REFERENCE_MONTH}
  />
);

const kpi = (name: string | RegExp) => screen.getByRole("group", { name });

function rowFor(name: string) {
  const row = screen.getByRole("link", { name }).closest("tr");
  if (!row) throw new Error(`No row for ${name}`);
  return within(row);
}

function teamAverage() {
  const match = /(\d\.\d)/.exec(kpi(/^Team average/).textContent ?? "");
  if (!match) throw new Error("No team average shown");
  return Number(match[1]);
}

describe("TeamOverviewClient", () => {
  it("shows the metrics for the data it is given: 20 employees, 17 completed, 3 pending", () => {
    render(dashboard());

    expect(kpi("Total employees")).toHaveTextContent("20");
    expect(kpi("Reviews completed")).toHaveTextContent("17");
    expect(kpi("Reviews pending")).toHaveTextContent("3");
    expect(kpi(/^Team average/)).toHaveTextContent("from 17 reviews");
    expect(screen.getAllByRole("rowheader")).toHaveLength(20);
    expect(screen.getByRole("status")).toHaveTextContent("Showing 20 of 20 employees");
  });

  it("renders on the server with no demo-session state", () => {
    const html = renderToString(dashboard());

    expect(html).toContain("Reviews completed");
    expect(html).not.toContain("Reset demo changes");
    expect(html).not.toContain("demo change");
    expect(html).not.toMatch(/in-memory/i);
  });

  it("needs no session provider (it reads nothing but its props)", () => {
    expect(() => render(dashboard())).not.toThrow();
  });

  it("never renders feedback text, because it never receives any", () => {
    render(dashboard());

    expect(document.body).not.toHaveTextContent("placeholder text for the synthetic demo");
  });
});

describe("TeamOverviewClient data freshness", () => {
  // After a save the server renders the dashboard again and sends new props.
  // Rerendering with new `reviews` is exactly that.
  const sven = MOCK_EMPLOYEES.find((employee) => employee.name === "Sven Holmgren");
  if (!sven) throw new Error("Missing synthetic data");
  const december = (employeeId: string, score: 1 | 3 | 5): Review => ({
    id: `fresh-${employeeId}`,
    employeeId,
    month: "2026-12",
    scores: { outputQuality: score, attendance: score, teamwork: score },
    feedback: "",
  });

  it("moves a pending employee to completed when the server sends their new review", () => {
    const view = render(dashboard());
    expect(rowFor("Sven Holmgren").getByText("Pending")).toBeInTheDocument();

    view.rerender(dashboard([...baseReviews, december(sven.id, 5)]));

    expect(kpi("Reviews completed")).toHaveTextContent("18");
    expect(kpi("Reviews pending")).toHaveTextContent("2");
    expect(rowFor("Sven Holmgren").queryByText("Pending")).not.toBeInTheDocument();
  });

  it("gives a new joiner a last-reviewed month and a score when their first review arrives", () => {
    const view = render(dashboard());
    expect(rowFor("Mateo Silva").queryByText("Dec 2026")).not.toBeInTheDocument();
    expect(rowFor("Mateo Silva").getByText("Pending")).toBeInTheDocument();

    view.rerender(dashboard([...baseReviews, december("emp-013", 5)]));

    expect(kpi("Reviews completed")).toHaveTextContent("18");
    expect(rowFor("Mateo Silva").queryByText("Pending")).not.toBeInTheDocument();
    expect(rowFor("Mateo Silva").getByText("Dec 2026")).toBeInTheDocument();
  });

  it("changes the averages but not the completed count when an edit arrives", () => {
    const view = render(dashboard());
    const before = teamAverage();

    const edited = baseReviews.map((review) =>
      review.employeeId === "emp-001" && review.month === "2026-12"
        ? { ...review, scores: { outputQuality: 1, attendance: 1, teamwork: 1 } as const }
        : review,
    );
    view.rerender(dashboard(edited));

    expect(kpi("Reviews completed")).toHaveTextContent("17");
    expect(teamAverage()).toBeLessThan(before);
  });
});
