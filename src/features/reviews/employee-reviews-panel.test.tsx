import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => import("@/test/next-link-mock"));

import { getEmployeeById } from "@/features/employees/mock-data";
import { getReviewsForEmployee } from "@/features/reviews/mock-data";

import { EmployeeReviewsPanel } from "./employee-reviews-panel";
import { Controls, makeReview, withSession, type Session } from "./review-session-test-utils";

function panel(employeeId: string) {
  const employee = getEmployeeById(employeeId);
  if (!employee) throw new Error(`Missing ${employeeId}`);
  return (
    <EmployeeReviewsPanel
      employeeId={employee.id}
      startMonth={employee.startMonth}
      baseReviews={getReviewsForEmployee(employee.id)}
    />
  );
}

const card = (name: string) => screen.getByRole("group", { name });
/** The history section, to tell its empty state from the "No reviews yet" hints on the overview cards. */
const history = () => {
  const section = screen.getByRole("heading", { level: 2, name: "Monthly review history" }).closest("section");
  if (!section) throw new Error("No history section");
  return within(section);
};
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

const december013 = makeReview({ employeeId: "emp-013", month: "2026-12", feedback: "Brand new review." });
const december001 = (() => {
  const original = getReviewsForEmployee("emp-001").find((review) => review.month === "2026-12");
  if (!original) throw new Error("Missing emp-001 December review");
  return {
    ...original,
    scores: { outputQuality: 1, attendance: 1, teamwork: 1 } as const,
    feedback: "Edited feedback.",
  };
})();

const ACTIONS: Record<string, (session: Session) => void> = {
  "create emp-013 December": (s) => s.saveReview(december013, "created"),
  "create emp-017 February": (s) =>
    s.saveReview(makeReview({ employeeId: "emp-017", month: "2026-02" }), "created"),
  "edit emp-001 December": (s) => s.saveReview(december001, "edited"),
  "edit emp-002 December": (s) =>
    s.saveReview(makeReview({ employeeId: "emp-002", month: "2026-12" }), "edited"),
};

function setup(employeeId: string) {
  return render(
    withSession(
      <>
        <Controls actions={ACTIONS} />
        {panel(employeeId)}
      </>,
    ),
  );
}

describe("EmployeeReviewsPanel with the base data", () => {
  it("shows the overview, current-period action and history for an employee with gaps (emp-017)", () => {
    setup("emp-017");

    expect(card("Completed reviews")).toHaveTextContent("9");
    expect(card("Completed reviews")).toHaveTextContent("of 12 months");
    expect(card("Latest review")).toHaveTextContent("Dec 2026");
    expect(screen.getByRole("heading", { level: 2, name: "Monthly review history" })).toBeInTheDocument();
    expect(screen.getAllByText("Missing")).toHaveLength(3);
    expect(screen.getByRole("link", { name: "Edit December 2026 review" })).toHaveAttribute(
      "href",
      "/manager/employees/emp-017/review/2026-12",
    );
    expect(screen.queryByRole("button", { name: "Reset demo changes" })).not.toBeInTheDocument();
    expect(screen.queryByText("Demo change")).not.toBeInTheDocument();
  });

  it("counts months from the review window, not from the timeline length (emp-016)", () => {
    setup("emp-016");

    // 8 reviews out of the 12 months in the window.
    expect(card("Completed reviews")).toHaveTextContent("8");
    expect(card("Completed reviews")).toHaveTextContent("of 12 months");
  });

  it("offers to create the current review when it is pending (emp-019)", () => {
    setup("emp-019");

    expect(screen.getAllByText("Pending").length).toBeGreaterThanOrEqual(2); // status badge and timeline badge
    // The review actions and the December history entry both lead to the same form.
    const create = screen.getAllByRole("link", { name: /^Create review\s+for December 2026$/ });
    expect(create).toHaveLength(2);
    for (const link of create) {
      expect(link).toHaveAttribute("href", "/manager/employees/emp-019/review/2026-12");
    }
    expect(card("Completed reviews")).toHaveTextContent("11");
    expect(screen.queryByText("Missing")).not.toBeInTheDocument();
  });

  it("shows the empty state and dashes for an employee with no reviews (emp-013)", () => {
    setup("emp-013");

    expect(history().getByText("No reviews yet")).toBeInTheDocument();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
    expect(card("Overall average")).toHaveTextContent("—");
    expect(card("Completed reviews")).toHaveTextContent("of 1 month");
    expect(screen.getByRole("link", { name: "Create review for December 2026" })).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("NaN");
  });
});

describe("EmployeeReviewsPanel with session changes", () => {
  it("shows a created review straight away", () => {
    setup("emp-013");

    click("create emp-013 December");

    expect(history().queryByText("No reviews yet")).not.toBeInTheDocument();
    const list = screen.getByRole("list", { name: "Monthly review history" });
    expect(within(list).getByText("Brand new review.")).toBeInTheDocument();
    expect(within(list).getByText("Reviewed")).toBeInTheDocument();
    expect(within(list).getByText("Demo change")).toBeInTheDocument();
    expect(card("Completed reviews")).toHaveTextContent("1");
    expect(card("Completed reviews")).toHaveTextContent("of 1 month");
    expect(screen.getByRole("link", { name: "Edit December 2026 review" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Create review for December 2026" })).not.toBeInTheDocument();
    expect(screen.getByText("1 demo change in this session.")).toBeInTheDocument();
  });

  it("replaces an edited review without adding another", () => {
    setup("emp-001");
    const overallBefore = card("Overall average").textContent;

    click("edit emp-001 December");

    expect(card("Completed reviews")).toHaveTextContent("12");
    expect(card("Overall average").textContent).not.toBe(overallBefore);
    expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(12);
    const december = screen.getByRole("heading", { level: 3, name: "December 2026" }).closest("li");
    expect(within(december as HTMLElement).getByText("Edited feedback.")).toBeInTheDocument();
    expect(within(december as HTMLElement).getByText("Overall 1.0")).toBeInTheDocument();
    expect(screen.getAllByText("Demo change")).toHaveLength(1);
  });

  it("turns a missing month into a reviewed one when a review is added for it", () => {
    setup("emp-017");

    click("create emp-017 February");

    expect(screen.getAllByText("Missing")).toHaveLength(2);
    expect(card("Completed reviews")).toHaveTextContent("10");
    expect(screen.getByRole("link", { name: /^Edit review\s+for February 2026$/ })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /^Create review\s+for February 2026$/ })).not.toBeInTheDocument();
    expect(screen.getAllByText("Demo change")).toHaveLength(1);
  });

  it("ignores another employee's session changes but still shows the session notice", () => {
    setup("emp-017");

    click("edit emp-002 December");

    expect(screen.queryByText("Demo change")).not.toBeInTheDocument();
    expect(card("Completed reviews")).toHaveTextContent("9");
    expect(screen.getByRole("status")).toHaveTextContent("1 demo change in this session.");
  });

  it("returns to the base data after Reset demo changes", () => {
    setup("emp-013");
    click("create emp-013 December");

    fireEvent.click(screen.getByRole("button", { name: "Reset demo changes" }));

    expect(history().getByText("No reviews yet")).toBeInTheDocument();
    expect(screen.queryByText("Demo change")).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(card("Completed reviews")).toHaveTextContent("0");
  });
});

describe("saved confirmation", () => {
  function setupLater(employeeId: string) {
    const ui = (shown: boolean) =>
      withSession(
        <>
          <Controls actions={ACTIONS} />
          {shown ? panel(employeeId) : null}
        </>,
      );
    const view = render(ui(false));
    return { show: () => view.rerender(ui(true)), hide: () => view.rerender(ui(false)) };
  }

  it("shows once, with the in-memory warning, when the page opens after a save", () => {
    const later = setupLater("emp-013");
    click("create emp-013 December");

    later.show();

    const messages = screen.getAllByRole("status");
    const banner = messages.find((node) => node.textContent?.includes("Review for December 2026 created."));
    expect(banner).toBeDefined();
    expect(banner).toHaveTextContent("in-memory state");
    expect(banner).toHaveTextContent("not stored in a database or in your browser");
  });

  it("says updated for an edit", () => {
    const later = setupLater("emp-001");
    click("edit emp-001 December");

    later.show();

    expect(screen.getByText("Review for December 2026 updated.")).toBeInTheDocument();
  });

  it("can be dismissed, and does not return when the page is opened again", () => {
    const later = setupLater("emp-013");
    click("create emp-013 December");
    later.show();

    fireEvent.click(screen.getByRole("button", { name: "Dismiss message" }));
    expect(screen.queryByText("Review for December 2026 created.")).not.toBeInTheDocument();

    later.hide();
    later.show();
    expect(screen.queryByText("Review for December 2026 created.")).not.toBeInTheDocument();
  });

  it("is not shown on another employee's page", () => {
    const later = setupLater("emp-017");
    click("create emp-013 December");

    later.show();

    expect(screen.queryByText(/Review for December 2026 created/)).not.toBeInTheDocument();
  });
});
