import { fireEvent, render, screen, within } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => import("@/test/next-link-mock"));

import { DEPARTMENTS, MOCK_EMPLOYEES } from "@/features/employees/mock-data";
import { MOCK_REFERENCE_MONTH, MOCK_REVIEWS } from "@/features/reviews/mock-data";

import { Controls, makeReview, withSession, type Session } from "./review-session-test-utils";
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

// The same reduced data the server section sends to the browser.
const members = MOCK_EMPLOYEES.map(({ id, name, jobTitle, department }) => ({
  id,
  name,
  jobTitle,
  department,
}));
const reviews = MOCK_REVIEWS.map((review) => ({ ...review, feedback: "" }));

const dashboard = () => (
  <TeamOverviewClient
    members={members}
    reviews={reviews}
    departments={DEPARTMENTS}
    period={MOCK_REFERENCE_MONTH}
  />
);

const sven = MOCK_EMPLOYEES.find((employee) => employee.name === "Sven Holmgren");
const amaraDecember = MOCK_REVIEWS.find(
  (review) => review.employeeId === "emp-001" && review.month === "2026-12",
);
if (!sven || !amaraDecember) throw new Error("Missing synthetic data");

const ACTIONS: Record<string, (session: Session) => void> = {
  "create Sven December": (s) =>
    s.saveReview(makeReview({ employeeId: sven.id, month: "2026-12" }), "created"),
  "create Mateo December": (s) =>
    s.saveReview(makeReview({ employeeId: "emp-013", month: "2026-12" }), "created"),
  "edit Amara December": (s) =>
    s.saveReview(
      { ...amaraDecember, scores: { outputQuality: 1, attendance: 1, teamwork: 1 } },
      "edited",
    ),
};

function setup() {
  return render(
    withSession(
      <>
        <Controls actions={ACTIONS} />
        {dashboard()}
      </>,
    ),
  );
}

const kpi = (name: string | RegExp) => screen.getByRole("group", { name });
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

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

describe("TeamOverviewClient with the base data", () => {
  it("matches the synthetic dataset: 20 employees, 17 completed, 3 pending", () => {
    setup();

    expect(kpi("Total employees")).toHaveTextContent("20");
    expect(kpi("Reviews completed")).toHaveTextContent("17");
    expect(kpi("Reviews pending")).toHaveTextContent("3");
    expect(kpi(/^Team average/)).toHaveTextContent("from 17 reviews");
    expect(screen.getAllByRole("rowheader")).toHaveLength(20);
    expect(screen.getByRole("status")).toHaveTextContent("Showing 20 of 20 employees");
    expect(screen.queryByRole("button", { name: "Reset demo changes" })).not.toBeInTheDocument();
  });

  it("renders with an empty session on the server, with no demo state in the HTML", () => {
    const html = renderToString(withSession(dashboard()));

    expect(html).toContain("Reviews completed");
    expect(html).not.toContain("Reset demo changes");
    expect(html).not.toContain("demo change");
  });
});

describe("TeamOverviewClient with session changes", () => {
  it("moves a pending employee to completed straight away", () => {
    setup();
    expect(rowFor("Sven Holmgren").getByText("Pending")).toBeInTheDocument();

    click("create Sven December");

    expect(kpi("Reviews completed")).toHaveTextContent("18");
    expect(kpi("Reviews pending")).toHaveTextContent("2");
    expect(kpi(/^Team average/)).toHaveTextContent("from 18 reviews");
    expect(screen.getByRole("heading", { level: 2, name: /Team average by criterion/ }).closest("div")).toHaveTextContent(
      "From 18 reviews",
    );
    expect(rowFor("Sven Holmgren").getByText("Completed")).toBeInTheDocument();
    expect(rowFor("Sven Holmgren").queryByText("Pending")).not.toBeInTheDocument();
    expect(screen.getAllByRole("rowheader")).toHaveLength(20);
  });

  it("gives a new joiner a last-reviewed month and a score", () => {
    setup();
    expect(rowFor("Mateo Silva").getAllByText("No reviews yet").length).toBeGreaterThan(0);

    click("create Mateo December");

    const mateo = rowFor("Mateo Silva");
    expect(mateo.queryByText("No reviews yet")).not.toBeInTheDocument();
    expect(mateo.getAllByText("Dec 2026").length).toBeGreaterThan(0);
    expect(mateo.getAllByText("4.0").length).toBeGreaterThan(0);
    expect(mateo.queryByText("—")).not.toBeInTheDocument();
  });

  it("changes the metrics for an edit without changing the completed count", () => {
    setup();
    const before = teamAverage();

    click("edit Amara December");

    expect(kpi("Reviews completed")).toHaveTextContent("17");
    expect(kpi("Reviews pending")).toHaveTextContent("3");
    expect(teamAverage()).toBeLessThan(before);
    expect(screen.getAllByRole("rowheader")).toHaveLength(20);
  });

  it("explains that the changes are temporary and offers a reset", () => {
    setup();

    click("create Sven December");

    expect(screen.getByText("1 demo change in this session.")).toBeInTheDocument();
    expect(screen.getByText(/in-memory state/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reset demo changes" })).toBeInTheDocument();
  });

  it("restores the base data on Reset demo changes", () => {
    setup();
    click("create Sven December");
    click("create Mateo December");
    expect(kpi("Reviews completed")).toHaveTextContent("19");

    fireEvent.click(screen.getByRole("button", { name: "Reset demo changes" }));

    expect(kpi("Reviews completed")).toHaveTextContent("17");
    expect(kpi("Reviews pending")).toHaveTextContent("3");
    expect(rowFor("Sven Holmgren").getByText("Pending")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reset demo changes" })).not.toBeInTheDocument();
  });
});
