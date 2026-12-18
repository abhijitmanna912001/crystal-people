import { Activity, type ReactNode } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ saveReview: vi.fn() }));

vi.mock("next/link", () => import("@/test/next-link-mock"));
vi.mock("@/features/reviews/actions", () => ({ saveReview: mocks.saveReview }));

import { getReviewsForEmployee } from "@/test/fixtures/reviews";
import { RedirectCatcher, makeRedirectError } from "@/test/redirect-harness";
import type { MonthKey, Review } from "@/types/performance";

import { ReviewForm } from "./review-form";
import { SAVE_MESSAGES, saveFailure } from "./review-save";

// See login-form.test.tsx: a request left hanging would block later tests.
const hanging: (() => void)[] = [];

function pendingSave() {
  let finish!: (value: unknown) => void;
  mocks.saveReview.mockReturnValue(new Promise((resolve) => (finish = resolve)));
  hanging.push(() => finish(saveFailure("unavailable")));
  return (value: unknown) => act(async () => finish(value));
}

beforeEach(() => {
  mocks.saveReview.mockReset();
  mocks.saveReview.mockResolvedValue(saveFailure("unavailable"));
});

afterEach(async () => {
  await act(async () => {
    for (const finish of hanging.splice(0)) finish();
  });
});

// The synthetic data is only a convenient fixture for "the review the server found".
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

function form({
  employeeId = "emp-013",
  employeeName = "Mateo Silva",
  month = "2026-12",
  base = null,
}: FormOptions = {}) {
  return <ReviewForm employeeId={employeeId} employeeName={employeeName} month={month} baseReview={base} />;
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

/** Fills the form validly and presses save. */
function fillAndSave(scores: [string, string, string] = ["4", "3", "5"], text = "Good month.") {
  pick(scores);
  type(text);
  fireEvent.click(submit());
}

describe("ReviewForm in create mode", () => {
  it("shows the heading, a read-only month and three empty score groups", () => {
    render(form());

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
    const { container } = render(form());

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

  it("no longer says that changes are temporary or kept in memory", () => {
    render(form());

    expect(screen.queryByText(/Demo only: saved changes are kept/)).not.toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/in-memory|not stored in a database/i);
  });

  it("has a Cancel link back to the employee page", () => {
    render(form());

    expect(screen.getByRole("link", { name: "Cancel" })).toHaveAttribute(
      "href",
      "/manager/employees/emp-013",
    );
  });

  it("shows the feedback counter and its limit", () => {
    render(form());

    expect(screen.getByText("0 / 1,000 characters")).toBeInTheDocument();
    type("  hello  ");
    expect(screen.getByText("5 / 1,000 characters")).toBeInTheDocument();
  });
});

describe("ReviewForm in edit mode", () => {
  it("opens with the existing scores and feedback from the server", () => {
    const base = baseReview("emp-001", "2026-12");
    render(form({ employeeId: "emp-001", employeeName: "Amara Okafor", base }));

    expect(screen.getByRole("heading", { level: 1, name: "Edit review" })).toBeInTheDocument();
    expect(radio("Output Quality", "5")).toBeChecked();
    expect(radio("Attendance", "5")).toBeChecked();
    expect(radio("Teamwork", "5")).toBeChecked();
    expect(feedback()).toHaveValue(base.feedback);
    expect(submit()).toHaveTextContent("Save changes");
  });
});

describe("ReviewForm validation", () => {
  it("shows an error summary and an error on every empty field, saving nothing", () => {
    render(form());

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
    expect(mocks.saveReview).not.toHaveBeenCalled();
  });

  it("moves focus to the first invalid field", () => {
    render(form());

    fireEvent.click(submit());

    expect(radio("Output Quality", "1")).toHaveFocus();
  });

  it("focuses the feedback box when only the feedback is invalid", () => {
    render(form());
    pick(["3", "3", "3"]);

    fireEvent.click(submit());

    expect(feedback()).toHaveFocus();
    expect(screen.getByRole("alert")).toHaveTextContent("Fix 1 problem before saving:");
  });

  it("focuses the matching field when a summary link is clicked", () => {
    render(form());
    fireEvent.click(submit());

    fireEvent.click(screen.getByRole("link", { name: "Choose a score from 1 to 5 for Teamwork." }));

    expect(radio("Teamwork", "1")).toHaveFocus();
  });

  it("rejects whitespace-only feedback without calling the server", () => {
    render(form());
    pick(["3", "3", "3"]);
    type("   \n  ");

    fireEvent.click(submit());

    expect(screen.getAllByText("Enter feedback for this review.").length).toBeGreaterThan(0);
    expect(mocks.saveReview).not.toHaveBeenCalled();
  });

  it("rejects feedback over 1,000 characters and shows the counter in the error state", () => {
    render(form());
    pick(["3", "3", "3"]);
    type("a".repeat(1001));
    expect(screen.getByText("1,001 / 1,000 characters").className).toContain("text-destructive");

    fireEvent.click(submit());

    expect(screen.getAllByText("Feedback must be 1,000 characters or fewer.").length).toBeGreaterThan(0);
    expect(mocks.saveReview).not.toHaveBeenCalled();
  });

  it("accepts exactly 1,000 characters", async () => {
    render(form());
    pick(["3", "3", "3"]);
    type("a".repeat(1000));

    fireEvent.click(submit());

    await waitFor(() => expect(mocks.saveReview).toHaveBeenCalledTimes(1));
    expect(mocks.saveReview.mock.calls[0][0].values.feedback).toHaveLength(1000);
  });

  it("clears each error as soon as its field is fixed", () => {
    render(form());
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
    render(form());

    type("   ");

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("ReviewForm saving", () => {
  it("sends the server the mode, employee, month and the typed values, and nothing else", async () => {
    render(form());

    fillAndSave(["4", "3", "5"], "  Good month.  ");

    await waitFor(() => expect(mocks.saveReview).toHaveBeenCalledTimes(1));
    expect(mocks.saveReview).toHaveBeenCalledWith({
      mode: "create",
      employeeId: "emp-013",
      month: "2026-12",
      values: { outputQuality: "4", attendance: "3", teamwork: "5", feedback: "  Good month.  " },
    });
  });

  it("never sends a user, role or reviewer: who is saving is decided on the server", async () => {
    render(form());

    fillAndSave();

    await waitFor(() => expect(mocks.saveReview).toHaveBeenCalled());
    const sent = mocks.saveReview.mock.calls[0][0];
    expect(Object.keys(sent).sort()).toEqual(["employeeId", "mode", "month", "values"]);
    expect(Object.keys(sent.values).sort()).toEqual(["attendance", "feedback", "outputQuality", "teamwork"]);
    expect(JSON.stringify(sent)).not.toMatch(/reviewer|role|manager|user/i);
  });

  it("sends mode edit for a month that already has a review", async () => {
    render(form({ employeeId: "emp-001", employeeName: "Amara Okafor", base: baseReview("emp-001", "2026-12") }));

    fireEvent.click(radio("Output Quality", "2"));
    fireEvent.click(submit());

    await waitFor(() => expect(mocks.saveReview).toHaveBeenCalledTimes(1));
    expect(mocks.saveReview.mock.calls[0][0]).toMatchObject({
      mode: "edit",
      employeeId: "emp-001",
      month: "2026-12",
      values: { outputQuality: "2" },
    });
  });

  it("shows progress, locks the button and ignores a second submit while the request runs", async () => {
    const finish = pendingSave();
    const { container } = render(form());

    fillAndSave();

    const busy = await screen.findByRole("button", { name: "Saving…" });
    expect(busy).toBeDisabled();
    expect(container.querySelector("form")).toHaveAttribute("aria-busy", "true");
    fireEvent.submit(container.querySelector("form") as HTMLFormElement);
    expect(mocks.saveReview).toHaveBeenCalledTimes(1);

    await finish(saveFailure("unavailable"));
    await waitFor(() => expect(submit()).toBeEnabled());
  });

  it("keeps the heading as Create while a new review is being saved", async () => {
    pendingSave();
    render(form());

    fillAndSave();

    await screen.findByRole("button", { name: "Saving…" });
    expect(screen.getByRole("heading", { level: 1, name: "Create review" })).toBeInTheDocument();
  });
});

describe("ReviewForm when the save succeeds (the action redirects)", () => {
  // Next.js REJECTS the action's promise with a redirect error and lets its
  // RedirectBoundary navigate. The form must not mistake that for a failure.
  it("passes the redirect on to the framework and shows no error", async () => {
    const redirectError = makeRedirectError("/manager/employees/emp-013?saved=created&month=2026-12");
    mocks.saveReview.mockRejectedValue(redirectError);
    vi.spyOn(console, "error").mockImplementation(() => {}); // React logs a caught render error
    const caught = vi.fn();
    render(<RedirectCatcher onCaught={caught}>{form()}</RedirectCatcher>);

    fillAndSave();

    await waitFor(() => expect(caught).toHaveBeenCalledWith(redirectError));
    expect(screen.queryByText(SAVE_MESSAGES.unavailable)).not.toBeInTheDocument();
  });
});

describe("ReviewForm when the save does not happen", () => {
  it.each([
    ["unauthenticated"],
    ["forbidden"],
    ["invalid-request"],
    ["invalid-month"],
    ["unavailable"],
  ] as const)("shows the server's message for %s and lets the manager try again", async (kind) => {
    mocks.saveReview.mockResolvedValue(saveFailure(kind));
    render(form());

    fillAndSave();

    const status = await screen.findByText(SAVE_MESSAGES[kind]);
    expect(status.closest("[role=status]")).not.toBeNull();
    await waitFor(() => expect(submit()).toBeEnabled());
    // What was typed is still there.
    expect(radio("Output Quality", "4")).toBeChecked();
    expect(feedback()).toHaveValue("Good month.");
  });

  it("shows a service message when the request itself fails (offline, server down)", async () => {
    mocks.saveReview.mockRejectedValue(new Error("fetch failed"));
    render(form());

    fillAndSave();

    expect(await screen.findByText(SAVE_MESSAGES.unavailable)).toBeInTheDocument();
    await waitFor(() => expect(submit()).toBeEnabled());
  });

  it("shows the server's field errors, with a summary and focus, when it finds what the browser did not", async () => {
    mocks.saveReview.mockResolvedValue(
      saveFailure("invalid", { feedback: "Feedback must be 1,000 characters or fewer." }),
    );
    render(form());

    fillAndSave();

    expect(await screen.findByRole("alert")).toHaveTextContent("Fix 1 problem before saving:");
    expect(feedback()).toHaveAttribute("aria-invalid", "true");
    await waitFor(() => expect(feedback()).toHaveFocus());
  });

  it("not-found on an edit tells the manager to go back", async () => {
    mocks.saveReview.mockResolvedValue(saveFailure("not-found"));
    render(form({ employeeId: "emp-001", employeeName: "Amara Okafor", base: baseReview("emp-001", "2026-12") }));

    fireEvent.click(radio("Output Quality", "2"));
    fireEvent.click(submit());

    expect(await screen.findByText(/could not be found\. Go back to the employee page/)).toBeInTheDocument();
  });

  it("clears an old message as soon as the next attempt starts", async () => {
    mocks.saveReview.mockResolvedValue(saveFailure("unavailable"));
    render(form());
    fillAndSave();
    await screen.findByText(SAVE_MESSAGES.unavailable);
    await waitFor(() => expect(submit()).toBeEnabled());

    pendingSave();
    fireEvent.click(submit());

    await screen.findByRole("button", { name: "Saving…" });
    expect(screen.queryByText(SAVE_MESSAGES.unavailable)).not.toBeInTheDocument();
  });
});

describe("ReviewForm duplicate prevention", () => {
  it("turns into an edit instead of adding a second review when one already exists", async () => {
    mocks.saveReview.mockResolvedValue(saveFailure("duplicate"));
    render(form());

    fillAndSave(["4", "3", "5"], "My text.");

    const notice = await screen.findByText(/A review for December 2026 already exists, so nothing was added twice/);
    expect(notice).toHaveTextContent("You are now editing that review: saving replaces its scores and feedback.");
    expect(screen.getByRole("heading", { level: 1, name: "Edit review" })).toBeInTheDocument();
    await waitFor(() => expect(submit()).toBeEnabled());
    expect(submit()).toHaveTextContent("Save changes");
    // The manager's own values are kept.
    expect(feedback()).toHaveValue("My text.");
    expect(radio("Output Quality", "4")).toBeChecked();
  });

  it("then saves as an edit", async () => {
    mocks.saveReview.mockResolvedValueOnce(saveFailure("duplicate"));
    render(form());
    fillAndSave();
    await screen.findByText(/already exists/);
    await waitFor(() => expect(submit()).toBeEnabled());

    mocks.saveReview.mockResolvedValueOnce(saveFailure("unavailable"));
    fireEvent.click(submit());

    await waitFor(() => expect(mocks.saveReview).toHaveBeenCalledTimes(2));
    expect(mocks.saveReview.mock.calls[0][0].mode).toBe("create");
    expect(mocks.saveReview.mock.calls[1][0].mode).toBe("edit");
  });
});

describe("ReviewForm when the route is hidden and shown again", () => {
  // Next.js keeps a route mounted but hidden after you leave it, with its state.
  function hiddenRoute(initial: Review | null = null) {
    function Route({ visible, base }: { visible: boolean; base: Review | null }): ReactNode {
      return <Activity mode={visible ? "visible" : "hidden"}>{form({ base })}</Activity>;
    }
    const view = render(<Route visible base={initial} />);
    return {
      hide: (base: Review | null = initial) => view.rerender(<Route visible={false} base={base} />),
      show: (base: Review | null = initial) => view.rerender(<Route visible base={base} />),
    };
  }

  const saved: Review = {
    id: "saved-review",
    employeeId: "emp-013",
    month: "2026-12",
    scores: { outputQuality: 4, attendance: 3, teamwork: 5 },
    feedback: "Saved text.",
  };

  it("discards an unsaved draft", () => {
    const route = hiddenRoute();
    pick(["4", "4", "4"]);
    type("A draft I walked away from.");

    act(() => route.hide());
    act(() => route.show());

    expect(feedback()).toHaveValue("");
    expect(within(group("Output Quality")).queryByRole("radio", { checked: true })).not.toBeInTheDocument();
  });

  it("opens as an edit of the saved review once the server has it, with Save enabled", () => {
    const route = hiddenRoute(null);
    pick(["1", "1", "1"]);
    type("Abandoned.");

    // The manager saved, left, and the server now has the review.
    act(() => route.hide(saved));
    act(() => route.show(saved));

    expect(screen.getByRole("heading", { level: 1, name: "Edit review" })).toBeInTheDocument();
    expect(submit()).toBeEnabled();
    expect(submit()).toHaveTextContent("Save changes");
    expect(radio("Output Quality", "4")).toBeChecked();
    expect(radio("Attendance", "3")).toBeChecked();
    expect(radio("Teamwork", "5")).toBeChecked();
    expect(feedback()).toHaveValue("Saved text.");
  });
});

describe("ReviewForm when the server's review changes", () => {
  const saved: Review = {
    id: "saved-review",
    employeeId: "emp-013",
    month: "2026-12",
    scores: { outputQuality: 2, attendance: 2, teamwork: 2 },
    feedback: "Server text.",
  };
  const elsewhere: Review = { ...saved, feedback: "Changed by someone else.", scores: { outputQuality: 5, attendance: 5, teamwork: 5 } };

  it("an untouched visible form follows a change made elsewhere", () => {
    const view = render(form({ base: saved }));
    expect(feedback()).toHaveValue("Server text.");

    view.rerender(form({ base: elsewhere }));

    expect(feedback()).toHaveValue("Changed by someone else.");
    expect(radio("Output Quality", "5")).toBeChecked();
  });

  it("a form the manager has started on keeps its draft when a change is made elsewhere", () => {
    const view = render(form({ base: saved }));
    type("My unfinished edit.");

    view.rerender(form({ base: elsewhere }));

    expect(feedback()).toHaveValue("My unfinished edit.");
  });

  it("a review that appears on the server while the form is open does not change a form in progress", () => {
    const view = render(form({ base: null }));
    pick(["3", "3", "3"]);

    view.rerender(form({ base: saved }));

    expect(screen.getByRole("heading", { level: 1, name: "Create review" })).toBeInTheDocument();
    expect(radio("Output Quality", "3")).toBeChecked();
  });

  it("does not rebuild the form it came from while saving, even if the server's review changes meanwhile", async () => {
    pendingSave();
    const view = render(form({ base: null }));
    fillAndSave(["4", "4", "4"], "In flight.");
    await screen.findByRole("button", { name: "Saving…" });

    // The refresh that follows a save delivers the new review while the request is still finishing.
    view.rerender(form({ base: saved }));

    expect(screen.getByRole("heading", { level: 1, name: "Create review" })).toBeInTheDocument();
    expect(feedback()).toHaveValue("In flight.");
    expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
  });
});
