import { Activity, useState, type ReactNode } from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/link", () => import("@/test/next-link-mock"));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  usePathname: () => null,
}));

import { getReviewsForEmployee } from "@/features/reviews/mock-data";
import type { MonthKey, Review } from "@/types/performance";

import { ReviewForm } from "./review-form";
import { Controls, makeReview, withSession } from "./review-session-test-utils";
import { useReviewSession } from "./review-session";

beforeEach(() => {
  push.mockClear();
});

/** Shows what the session holds, so tests can check what a save wrote. */
function SessionProbe() {
  const { overlayReviews, lastSaved } = useReviewSession();
  return (
    <>
      <output data-testid="count">{overlayReviews.length}</output>
      <output data-testid="overlay">{JSON.stringify(overlayReviews)}</output>
      <output data-testid="saved">{JSON.stringify(lastSaved)}</output>
    </>
  );
}

const overlay = (): Review[] => JSON.parse(screen.getByTestId("overlay").textContent ?? "[]");
const saved = () => JSON.parse(screen.getByTestId("saved").textContent ?? "null");
const count = () => Number(screen.getByTestId("count").textContent);

function baseReview(employeeId: string, month: MonthKey) {
  const review = getReviewsForEmployee(employeeId).find((item) => item.month === month);
  if (!review) throw new Error(`No ${employeeId} review for ${month}`);
  return review;
}

type FormOptions = {
  employeeId?: string;
  employeeName?: string;
  month?: MonthKey;
  base?: Review | null;
};

function form({ employeeId = "emp-013", employeeName = "Mateo Silva", month = "2026-12", base = null }: FormOptions = {}) {
  return <ReviewForm employeeId={employeeId} employeeName={employeeName} month={month} baseReview={base} />;
}

function renderForm(options: FormOptions = {}, extra: ReactNode = null) {
  return render(
    withSession(
      <>
        <SessionProbe />
        {extra}
        {form(options)}
      </>,
    ),
  );
}

const group = (name: string) => screen.getByRole("radiogroup", { name });
const radio = (groupName: string, score: string) =>
  within(group(groupName)).getByRole("radio", { name: score });
const feedback = () => screen.getByRole("textbox", { name: "Manager feedback" });
const submit = () => screen.getByRole("button", { name: /^(Create review|Save changes|Saving…)$/ });

function pick(scores: [string, string, string]) {
  fireEvent.click(radio("Output Quality", scores[0]));
  fireEvent.click(radio("Attendance", scores[1]));
  fireEvent.click(radio("Teamwork", scores[2]));
}

function type(text: string) {
  fireEvent.change(feedback(), { target: { value: text } });
}

describe("ReviewForm in create mode", () => {
  it("shows the heading, a read-only month and three empty score groups", () => {
    renderForm();

    expect(screen.getByRole("heading", { level: 1, name: "Create review" })).toBeInTheDocument();
    expect(screen.getByText("Mateo Silva · December 2026")).toBeInTheDocument();
    expect(screen.getByTestId("review-month")).toHaveTextContent("December 2026");
    // The month is text, not a control: it can not be changed or mistyped.
    expect(screen.queryByRole("textbox", { name: /month/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();

    for (const name of ["Output Quality", "Attendance", "Teamwork"]) {
      expect(within(group(name)).getAllByRole("radio")).toHaveLength(5);
      expect(within(group(name)).queryByRole("radio", { checked: true })).not.toBeInTheDocument();
    }
    expect(feedback()).toHaveValue("");
    expect(submit()).toHaveTextContent("Create review");
  });

  it("uses native radio inputs inside fieldsets with legends", () => {
    const { container } = renderForm();

    const fieldsets = container.querySelectorAll("fieldset");
    expect(fieldsets).toHaveLength(3);
    for (const fieldset of fieldsets) {
      expect(fieldset.querySelector("legend")).not.toBeNull();
      for (const input of fieldset.querySelectorAll("input")) {
        expect(input).toHaveAttribute("type", "radio");
      }
    }
    // One name per group, so the browser gives each group arrow-key behaviour.
    const names = [...container.querySelectorAll('input[type="radio"]')].map((input) =>
      input.getAttribute("name"),
    );
    expect(new Set(names).size).toBe(3);
  });

  it("says the changes are temporary and in memory only", () => {
    renderForm();

    const notice = screen.getByText(/Demo only: saved changes are kept in this app's in-memory state/);
    expect(notice).toHaveTextContent("not stored in a database or in your browser");
    expect(notice).toHaveTextContent("lost when you reload the page or leave the manager area");
  });

  it("has a Cancel link back to the employee page", () => {
    renderForm();

    expect(screen.getByRole("link", { name: "Cancel" })).toHaveAttribute(
      "href",
      "/manager/employees/emp-013",
    );
  });

  it("shows the feedback counter and its limit", () => {
    renderForm();

    expect(screen.getByText("0 / 1,000 characters")).toBeInTheDocument();
    type("  hello  ");
    expect(screen.getByText("5 / 1,000 characters")).toBeInTheDocument();
  });
});

describe("ReviewForm in edit mode", () => {
  it("opens with the existing scores and feedback", () => {
    const base = baseReview("emp-001", "2026-12");
    renderForm({ employeeId: "emp-001", employeeName: "Amara Okafor", base });

    expect(screen.getByRole("heading", { level: 1, name: "Edit review" })).toBeInTheDocument();
    expect(radio("Output Quality", "5")).toBeChecked();
    expect(radio("Attendance", "5")).toBeChecked();
    expect(radio("Teamwork", "5")).toBeChecked();
    expect(feedback()).toHaveValue(base.feedback);
    expect(submit()).toHaveTextContent("Save changes");
  });

  it("prefers a review changed earlier in this session over the synthetic one", () => {
    const base = baseReview("emp-001", "2026-12");
    const earlier = { ...base, scores: { outputQuality: 2, attendance: 3, teamwork: 4 } as const, feedback: "Changed earlier." };
    render(
      withSession(
        <>
          <Controls actions={{ "save earlier": (s) => s.saveReview(earlier, "edited") }} />
          <ReopenableForm options={{ employeeId: "emp-001", employeeName: "Amara Okafor", base }} />
        </>,
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "save earlier" }));

    fireEvent.click(screen.getByRole("button", { name: "close form" }));
    fireEvent.click(screen.getByRole("button", { name: "open form" }));

    expect(radio("Output Quality", "2")).toBeChecked();
    expect(radio("Teamwork", "4")).toBeChecked();
    expect(feedback()).toHaveValue("Changed earlier.");
    expect(screen.getByRole("heading", { level: 1, name: "Edit review" })).toBeInTheDocument();
  });
});

/** Lets a test unmount and mount a fresh form inside the same session. */
function ReopenableForm({ options }: { options: FormOptions }) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button type="button" onClick={() => setOpen(false)}>
        close form
      </button>
      <button type="button" onClick={() => setOpen(true)}>
        open form
      </button>
      {open ? form(options) : null}
    </>
  );
}


describe("ReviewForm validation", () => {
  it("shows an error summary and an error on every empty field, saving nothing", () => {
    renderForm();

    fireEvent.click(submit());

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Fix 4 problems before saving:");
    for (const message of [
      "Choose a score from 1 to 5 for Output Quality.",
      "Choose a score from 1 to 5 for Attendance.",
      "Choose a score from 1 to 5 for Teamwork.",
      "Enter feedback for this review.",
    ]) {
      expect(within(alert).getByRole("link", { name: message })).toBeInTheDocument();
    }
    expect(group("Output Quality")).toHaveAttribute("aria-invalid", "true");
    expect(group("Output Quality")).toHaveAccessibleDescription(
      /Choose a score from 1 to 5 for Output Quality\./,
    );
    expect(feedback()).toHaveAttribute("aria-invalid", "true");
    expect(feedback()).toHaveAccessibleDescription(/Enter feedback for this review\./);
    expect(push).not.toHaveBeenCalled();
    expect(count()).toBe(0);
  });

  it("moves focus to the first invalid field", () => {
    renderForm();

    fireEvent.click(submit());

    expect(radio("Output Quality", "1")).toHaveFocus();
  });

  it("focuses the feedback box when only the feedback is invalid", () => {
    renderForm();
    pick(["3", "3", "3"]);

    fireEvent.click(submit());

    expect(feedback()).toHaveFocus();
    expect(screen.getByRole("alert")).toHaveTextContent("Fix 1 problem before saving:");
  });

  it("focuses the matching field when a summary link is clicked", () => {
    renderForm();
    fireEvent.click(submit());

    fireEvent.click(screen.getByRole("link", { name: "Choose a score from 1 to 5 for Teamwork." }));

    expect(radio("Teamwork", "1")).toHaveFocus();
  });

  it("rejects whitespace-only feedback", () => {
    renderForm();
    pick(["3", "3", "3"]);
    type("   \n  ");

    fireEvent.click(submit());

    expect(screen.getAllByText("Enter feedback for this review.").length).toBeGreaterThan(0);
    expect(push).not.toHaveBeenCalled();
  });

  it("rejects feedback over 1,000 characters and shows the counter in the error state", () => {
    renderForm();
    pick(["3", "3", "3"]);
    type("a".repeat(1001));

    expect(screen.getByText("1,001 / 1,000 characters").className).toContain("text-destructive");
    fireEvent.click(submit());

    expect(screen.getAllByText("Feedback must be 1,000 characters or fewer.").length).toBeGreaterThan(0);
    expect(push).not.toHaveBeenCalled();
    expect(count()).toBe(0);
  });

  it("accepts exactly 1,000 characters", () => {
    renderForm();
    pick(["3", "3", "3"]);
    type("a".repeat(1000));

    fireEvent.click(submit());

    expect(count()).toBe(1);
    expect(overlay()[0].feedback).toHaveLength(1000);
  });

  it("clears each error as soon as its field is fixed", () => {
    renderForm();
    fireEvent.click(submit());

    fireEvent.click(radio("Attendance", "4"));
    expect(screen.getByRole("alert")).toHaveTextContent("Fix 3 problems before saving:");
    expect(group("Attendance")).not.toHaveAttribute("aria-invalid");

    type("Some feedback.");
    expect(screen.getByRole("alert")).toHaveTextContent("Fix 2 problems before saving:");

    pick(["1", "4", "5"]);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("does not show errors before the first submit", () => {
    renderForm();

    type("   ");

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("ReviewForm saving a new review", () => {
  it("stores one review in the session, with the deterministic id and trimmed feedback", () => {
    renderForm();
    pick(["4", "3", "5"]);
    type("  Steady month.  ");

    fireEvent.click(submit());

    expect(count()).toBe(1);
    expect(overlay()[0]).toEqual({
      id: "rev-emp-013-2026-12",
      employeeId: "emp-013",
      month: "2026-12",
      scores: { outputQuality: 4, attendance: 3, teamwork: 5 },
      feedback: "Steady month.",
    });
    expect(saved()).toEqual({ employeeId: "emp-013", month: "2026-12", mode: "created" });
  });

  it("returns to the employee page and locks the button so a second click saves nothing more", () => {
    renderForm();
    pick(["4", "3", "5"]);
    type("Steady month.");

    fireEvent.click(submit());

    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith("/manager/employees/emp-013");
    expect(submit()).toBeDisabled();
    expect(submit()).toHaveTextContent("Saving…");

    fireEvent.submit(screen.getByRole("form", { name: "Monthly review form" }));
    expect(push).toHaveBeenCalledTimes(1);
    expect(count()).toBe(1);
  });

  it("keeps the heading as Create until the page has left, even though the session now holds the review", () => {
    renderForm();
    pick(["4", "3", "5"]);
    type("Steady month.");

    fireEvent.click(submit());

    expect(screen.getByRole("heading", { level: 1, name: "Create review" })).toBeInTheDocument();
  });

  it("creates a review for a month that was missing", () => {
    renderForm({ employeeId: "emp-017", employeeName: "Quentin Dubois", month: "2026-02" });
    pick(["2", "2", "3"]);
    type("Late review.");

    fireEvent.click(submit());

    expect(overlay()[0]).toMatchObject({ id: "rev-emp-017-2026-02", month: "2026-02" });
    expect(push).toHaveBeenCalledWith("/manager/employees/emp-017");
  });
});

describe("ReviewForm saving an edit", () => {
  it("keeps the review id, employee and month, and replaces scores and feedback", () => {
    const base = baseReview("emp-001", "2026-12");
    renderForm({ employeeId: "emp-001", employeeName: "Amara Okafor", base });
    fireEvent.click(radio("Output Quality", "2"));
    type("Edited feedback.");

    fireEvent.click(submit());

    expect(count()).toBe(1);
    expect(overlay()[0]).toEqual({
      id: base.id,
      employeeId: "emp-001",
      month: "2026-12",
      scores: { outputQuality: 2, attendance: 5, teamwork: 5 },
      feedback: "Edited feedback.",
    });
    expect(saved()).toEqual({ employeeId: "emp-001", month: "2026-12", mode: "edited" });
    expect(push).toHaveBeenCalledWith("/manager/employees/emp-001");
  });

  it("edits the session's review again without adding a second one", () => {
    const base = baseReview("emp-001", "2026-12");
    render(
      withSession(
        <>
          <SessionProbe />
          <ReopenableForm options={{ employeeId: "emp-001", employeeName: "Amara Okafor", base }} />
        </>,
      ),
    );
    fireEvent.click(radio("Output Quality", "1"));
    fireEvent.click(submit());
    fireEvent.click(screen.getByRole("button", { name: "close form" }));
    fireEvent.click(screen.getByRole("button", { name: "open form" }));
    expect(radio("Output Quality", "1")).toBeChecked();

    fireEvent.click(radio("Output Quality", "3"));
    fireEvent.click(submit());

    expect(count()).toBe(1);
    expect(overlay()[0]).toMatchObject({ id: base.id, scores: { outputQuality: 3 } });
  });
});

describe("ReviewForm duplicate prevention", () => {
  it("turns into an edit instead of adding a second review when one appears while the form is open", () => {
    renderForm(
      {},
      <Controls
        actions={{
          "add elsewhere": (s) =>
            s.saveReview(makeReview({ employeeId: "emp-013", month: "2026-12", feedback: "Added elsewhere." }), "created"),
        }}
      />,
    );
    pick(["4", "4", "4"]);
    type("My own feedback.");
    fireEvent.click(screen.getByRole("button", { name: "add elsewhere" }));
    expect(count()).toBe(1);

    fireEvent.click(submit());

    expect(count()).toBe(1);
    expect(overlay()[0].feedback).toBe("Added elsewhere.");
    expect(push).not.toHaveBeenCalled();
    expect(screen.getByText(/already exists, so nothing was added twice/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Edit review" })).toBeInTheDocument();
    expect(submit()).toHaveTextContent("Save changes");
    // What the manager typed is kept.
    expect(feedback()).toHaveValue("My own feedback.");

    fireEvent.click(submit());

    expect(count()).toBe(1);
    expect(overlay()[0]).toMatchObject({
      id: "rev-emp-013-2026-12",
      feedback: "My own feedback.",
    });
    expect(saved().mode).toBe("edited");
    expect(push).toHaveBeenCalledTimes(1);
  });
});

describe("ReviewForm when the route is hidden and shown again", () => {
  function hiddenRoute() {
    function Route({ visible }: { visible: boolean }) {
      return withSession(
        <>
          <SessionProbe />
          <Activity mode={visible ? "visible" : "hidden"}>{form()}</Activity>
        </>,
      );
    }
    const view = render(<Route visible />);
    return {
      hide: () => view.rerender(<Route visible={false} />),
      show: () => view.rerender(<Route visible />),
    };
  }

  it("discards an unsaved draft", () => {
    const route = hiddenRoute();
    pick(["4", "4", "4"]);
    type("A draft I walked away from.");

    act(() => route.hide());
    act(() => route.show());

    expect(feedback()).toHaveValue("");
    expect(within(group("Output Quality")).queryByRole("radio", { checked: true })).not.toBeInTheDocument();
    expect(count()).toBe(0);
  });

  it("opens as an edit of the saved review, with Save enabled again", () => {
    const route = hiddenRoute();
    pick(["4", "3", "5"]);
    type("Saved text.");
    fireEvent.click(submit());
    expect(submit()).toBeDisabled();

    act(() => route.hide());
    act(() => route.show());

    expect(screen.getByRole("heading", { level: 1, name: "Edit review" })).toBeInTheDocument();
    expect(submit()).toBeEnabled();
    expect(submit()).toHaveTextContent("Save changes");
    expect(radio("Output Quality", "4")).toBeChecked();
    expect(radio("Attendance", "3")).toBeChecked();
    expect(radio("Teamwork", "5")).toBeChecked();
    expect(feedback()).toHaveValue("Saved text.");
    expect(count()).toBe(1);
  });
});

// Regression: Next.js keeps the form route mounted but hidden after a save. If
// "Reset demo changes" is clicked on the employee page while the form is hidden,
// revealing the form used to show the old saved values in Edit mode, and saving
// failed because that review no longer existed.
describe("ReviewForm when the stored review changes", () => {
  const ELSEWHERE = makeReview({
    employeeId: "emp-013",
    month: "2026-12",
    feedback: "Saved elsewhere.",
  });

  /** The form route (can be hidden), plus controls that stand in for the employee page. */
  function routeWithControls(options: FormOptions = {}) {
    function Route({ visible }: { visible: boolean }) {
      return withSession(
        <>
          <SessionProbe />
          <Controls
            actions={{
              "reset demo changes": (s) => s.resetDemoChanges(),
              "save elsewhere": (s) => s.saveReview(ELSEWHERE, "created"),
            }}
          />
          <Activity mode={visible ? "visible" : "hidden"}>{form(options)}</Activity>
        </>,
      );
    }
    const view = render(<Route visible />);
    return {
      hide: () => act(() => view.rerender(<Route visible={false} />)),
      show: () => act(() => view.rerender(<Route visible />)),
    };
  }

  const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

  it("save, Reset demo changes, reopen: the form is a fresh Create form, and creating works", () => {
    const route = routeWithControls();
    pick(["4", "3", "5"]);
    type("Saved once.");
    fireEvent.click(submit());
    expect(count()).toBe(1);
    expect(push).toHaveBeenCalledTimes(1);

    route.hide(); // the employee page is now showing
    click("reset demo changes");
    expect(count()).toBe(0);
    route.show(); // the manager reopens the same employee and month

    expect(screen.getByRole("heading", { level: 1, name: "Create review" })).toBeInTheDocument();
    expect(submit()).toBeEnabled();
    expect(submit()).toHaveTextContent("Create review");
    expect(feedback()).toHaveValue("");
    for (const name of ["Output Quality", "Attendance", "Teamwork"]) {
      expect(within(group(name)).queryByRole("radio", { checked: true })).not.toBeInTheDocument();
    }

    // It is a working Create form: it saves a new review instead of reporting a missing one.
    pick(["2", "2", "2"]);
    type("Second attempt.");
    fireEvent.click(submit());

    expect(screen.queryByText(/could not be found/)).not.toBeInTheDocument();
    expect(count()).toBe(1);
    expect(overlay()[0]).toMatchObject({ id: "rev-emp-013-2026-12", feedback: "Second attempt." });
    expect(saved().mode).toBe("created");
    expect(push).toHaveBeenCalledTimes(2);
  });

  it("edit, Reset demo changes, reopen: the form shows the original synthetic review again", () => {
    const base = baseReview("emp-001", "2026-12");
    const route = routeWithControls({ employeeId: "emp-001", employeeName: "Amara Okafor", base });
    fireEvent.click(radio("Output Quality", "1"));
    type("An edit I later reset.");
    fireEvent.click(submit());
    expect(count()).toBe(1);

    route.hide();
    click("reset demo changes");
    route.show();

    expect(screen.getByRole("heading", { level: 1, name: "Edit review" })).toBeInTheDocument();
    expect(submit()).toBeEnabled();
    expect(radio("Output Quality", "5")).toBeChecked();
    expect(feedback()).toHaveValue(base.feedback);

    fireEvent.click(radio("Output Quality", "2"));
    fireEvent.click(submit());
    expect(count()).toBe(1);
    expect(overlay()[0]).toMatchObject({ id: base.id, scores: { outputQuality: 2 } });
  });

  it("a review saved elsewhere while the form is hidden shows up when it is revealed", () => {
    const route = routeWithControls();
    route.hide();

    click("save elsewhere");
    route.show();

    expect(screen.getByRole("heading", { level: 1, name: "Edit review" })).toBeInTheDocument();
    expect(feedback()).toHaveValue("Saved elsewhere.");
    expect(submit()).toHaveTextContent("Save changes");
  });

  it("an untouched visible form follows a change made elsewhere", () => {
    renderForm({}, <Controls actions={{ "save elsewhere": (s) => s.saveReview(ELSEWHERE, "created") }} />);
    expect(screen.getByRole("heading", { level: 1, name: "Create review" })).toBeInTheDocument();

    click("save elsewhere");

    expect(screen.getByRole("heading", { level: 1, name: "Edit review" })).toBeInTheDocument();
    expect(feedback()).toHaveValue("Saved elsewhere.");
  });

  it("a form the manager has started on keeps its draft when a change is made elsewhere", () => {
    renderForm({}, <Controls actions={{ "save elsewhere": (s) => s.saveReview(ELSEWHERE, "created") }} />);
    pick(["4", "4", "4"]);
    type("My draft.");

    click("save elsewhere");

    expect(screen.getByRole("heading", { level: 1, name: "Create review" })).toBeInTheDocument();
    expect(feedback()).toHaveValue("My draft.");
    expect(radio("Output Quality", "4")).toBeChecked();
  });

  it("does not rebuild a new review's form during its own save", () => {
    renderForm();
    pick(["4", "3", "5"]);
    type("Steady month.");

    fireEvent.click(submit());

    // The session now holds the review, but this form is still the one that saved it.
    expect(count()).toBe(1);
    expect(screen.getByRole("heading", { level: 1, name: "Create review" })).toBeInTheDocument();
    expect(submit()).toBeDisabled();
    expect(submit()).toHaveTextContent("Saving…");
    expect(feedback()).toHaveValue("Steady month.");
    expect(radio("Teamwork", "5")).toBeChecked();
    expect(push).toHaveBeenCalledTimes(1);
  });

  it("does not rebuild an edit form during its own save, even when nothing was changed", () => {
    const base = baseReview("emp-001", "2026-12");
    renderForm({ employeeId: "emp-001", employeeName: "Amara Okafor", base });

    fireEvent.click(submit()); // Save changes, with no edits

    expect(count()).toBe(1);
    expect(screen.getByRole("heading", { level: 1, name: "Edit review" })).toBeInTheDocument();
    expect(submit()).toBeDisabled(); // a rebuilt form would be enabled again
    expect(submit()).toHaveTextContent("Saving…");
    expect(feedback()).toHaveValue(base.feedback);
    expect(push).toHaveBeenCalledTimes(1);
  });
});
