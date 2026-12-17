import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { replace } = vi.hoisted(() => ({ replace: vi.fn() }));

vi.mock("next/link", () => import("@/test/next-link-mock"));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
  usePathname: () => null,
}));

import { getEmployeeById } from "@/test/fixtures/employees";
import { MOCK_REVIEW_WINDOW, getReviewsForEmployee } from "@/test/fixtures/reviews";
import type { Review } from "@/types/performance";

import { EmployeeReviewsPanel } from "./employee-reviews-panel";
import type { SavedReview } from "./review-links";
import type { ReviewWindowConfig } from "./review-rules";

// The panel renders what the server read for this request. The synthetic data is
// only a convenient fixture for that: it plays the part of "rows from the database".
function panel(
  employeeId: string,
  options: { reviews?: readonly Review[]; saved?: SavedReview | null; window?: ReviewWindowConfig } = {},
) {
  const employee = getEmployeeById(employeeId);
  if (!employee) throw new Error(`Missing ${employeeId}`);
  return (
    <EmployeeReviewsPanel
      employeeId={employee.id}
      startMonth={employee.startMonth}
      reviews={options.reviews ?? getReviewsForEmployee(employee.id)}
      window={options.window ?? MOCK_REVIEW_WINDOW}
      saved={options.saved ?? null}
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

beforeEach(() => {
  replace.mockClear();
});

describe("EmployeeReviewsPanel", () => {
  it("shows the overview, current-period action and history for an employee with gaps (emp-017)", () => {
    render(panel("emp-017"));

    expect(card("Completed reviews")).toHaveTextContent("9");
    expect(card("Completed reviews")).toHaveTextContent("of 12 months");
    expect(card("Latest review")).toHaveTextContent("Dec 2026");
    expect(screen.getByRole("heading", { level: 2, name: "Monthly review history" })).toBeInTheDocument();
    expect(screen.getAllByText("Missing")).toHaveLength(3);
    expect(screen.getByRole("link", { name: "Edit December 2026 review" })).toHaveAttribute(
      "href",
      "/manager/employees/emp-017/review/2026-12",
    );
  });

  it("counts months from the review window, not from the timeline length (emp-016)", () => {
    render(panel("emp-016"));

    // 8 reviews out of the 12 months in the window.
    expect(card("Completed reviews")).toHaveTextContent("8");
    expect(card("Completed reviews")).toHaveTextContent("of 12 months");
  });

  it("offers to create the current review when it is pending (emp-019)", () => {
    render(panel("emp-019"));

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
    render(panel("emp-013"));

    expect(history().getByText("No reviews yet")).toBeInTheDocument();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
    expect(card("Overall average")).toHaveTextContent("—");
    expect(card("Completed reviews")).toHaveTextContent("of 1 month");
    expect(screen.getByRole("link", { name: "Create review for December 2026" })).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("NaN");
  });

  it("carries no demo-session wording or controls", () => {
    render(panel("emp-001"));

    expect(screen.queryByRole("button", { name: "Reset demo changes" })).not.toBeInTheDocument();
    expect(screen.queryByText("Demo change")).not.toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/in-memory|not stored in a database/i);
  });
});

describe("EmployeeReviewsPanel data freshness", () => {
  // After a save the server renders the page again and the panel gets new props.
  // Rerendering with a new `reviews` array is exactly that.
  const december: Review = {
    id: "new-review",
    employeeId: "emp-013",
    month: "2026-12",
    scores: { outputQuality: 5, attendance: 5, teamwork: 5 },
    feedback: "Saved on the server.",
  };

  it("turns a pending month into a reviewed one when the server sends the new review", () => {
    const view = render(panel("emp-013", { reviews: [] }));
    expect(screen.getByRole("link", { name: "Create review for December 2026" })).toBeInTheDocument();

    view.rerender(panel("emp-013", { reviews: [december] }));

    expect(screen.getByRole("link", { name: "Edit December 2026 review" })).toBeInTheDocument();
    expect(screen.getByText("Saved on the server.")).toBeInTheDocument();
    expect(card("Completed reviews")).toHaveTextContent("1");
  });

  it("shows an edit's new scores in place, without adding a second review", () => {
    const original = getReviewsForEmployee("emp-001");
    const view = render(panel("emp-001", { reviews: original }));
    const before = card("Completed reviews").textContent;

    const edited: Review[] = original.map((review) =>
      review.month === "2026-12"
        ? { ...review, feedback: "Edited on the server.", scores: { outputQuality: 1, attendance: 1, teamwork: 1 } }
        : review,
    );
    view.rerender(panel("emp-001", { reviews: edited }));

    expect(screen.getByText("Edited on the server.")).toBeInTheDocument();
    expect(card("Completed reviews").textContent).toBe(before);
  });

  it("uses the review period it is given for the current month", () => {
    render(
      panel("emp-001", {
        window: { periodStart: "2026-01", referenceMonth: "2026-06" },
        reviews: getReviewsForEmployee("emp-001").filter((review) => review.month <= "2026-06"),
      }),
    );

    expect(screen.getByRole("link", { name: "Edit June 2026 review" })).toBeInTheDocument();
    expect(card("Completed reviews")).toHaveTextContent("of 6 months");
  });
});

describe("saved confirmation", () => {
  it("shows nothing when the page was not opened after a save", () => {
    render(panel("emp-013"));

    expect(screen.queryByRole("button", { name: "Dismiss message" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Review for December 2026/)).not.toBeInTheDocument();
  });

  it("says created after a create, without any in-memory warning", () => {
    render(panel("emp-013", { saved: { mode: "created", month: "2026-12" } }));

    const banner = screen.getByText("Review for December 2026 created.").closest("[role=status]");
    expect(banner).not.toBeNull();
    expect(banner).not.toHaveTextContent(/in-memory|not stored/i);
  });

  it("says updated after an edit", () => {
    render(panel("emp-001", { saved: { mode: "edited", month: "2026-12" } }));

    expect(screen.getByText("Review for December 2026 updated.")).toBeInTheDocument();
  });

  it("is dismissed by removing it from the URL, because that is where it lives", () => {
    render(panel("emp-013", { saved: { mode: "created", month: "2026-12" } }));

    fireEvent.click(screen.getByRole("button", { name: "Dismiss message" }));

    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith("/manager/employees/emp-013", { scroll: false });
  });
});
