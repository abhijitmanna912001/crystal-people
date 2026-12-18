import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { REVIEWS, validContent } from "@insight-shared/testing/fixtures.ts";
import { LIMITS } from "@insight-shared/insight-schema.ts";
import type { Review } from "@/types/performance";

const mocks = vi.hoisted(() => ({ save: vi.fn(), approve: vi.fn(), reject: vi.fn() }));
vi.mock("./actions", () => ({ saveInsightDraft: mocks.save, approveInsight: mocks.approve, rejectInsight: mocks.reject }));
vi.mock("next/navigation", async () => {
  const actual = await vi.importActual<typeof import("next/navigation")>("next/navigation");
  return { ...actual, unstable_rethrow: () => undefined };
});

import { EDIT_LIMITS, EDIT_MESSAGES, describeIssues, editFailure } from "./editing";
import { InsightEditor } from "./insight-editor";
import { buildInsightView } from "./insight-view";
import type { InsightRow } from "./queries";

const EMPLOYEE_ID = "e0000000-0000-4000-8000-000000000001";
const INSIGHT_ID = "66666666-6666-4666-8666-666666666666";

function reviews(): Review[] {
  return REVIEWS.map((review, index) => ({
    id: `d0000000-0000-4000-8000-00000000000${index}`,
    employeeId: EMPLOYEE_ID,
    month: review.month as Review["month"],
    scores: { outputQuality: 3, attendance: 3, teamwork: 3 },
    feedback: review.feedback,
  }));
}
function setup(props: { stale?: boolean; replaces?: { approvedOn: string | null } | null } = {}) {
  const content = validContent();
  const row: InsightRow = {
    id: INSIGHT_ID,
    employeeId: EMPLOYEE_ID,
    status: "draft",
    content: content as unknown as InsightRow["content"],
    sourceReviewCount: 4,
    sourceFirstMonth: "2026-01-01",
    sourceLastMonth: "2026-04-01",
    staleAt: null,
    approvedAt: null,
    createdAt: "2026-12-18T12:00:00+00:00",
  };
  const built = buildInsightView(row, EMPLOYEE_ID, reviews());
  if (!built.ok) throw new Error("fixture invalid");
  render(
    <InsightEditor insightId={INSIGHT_ID} content={built.content} view={built.view} stale={props.stale ?? false} replaces={props.replaces ?? null} />,
  );
  return built.content;
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const summary = () => screen.getByLabelText("Summary") as HTMLTextAreaElement;
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}
async function click(element: HTMLElement) {
  await act(async () => {
    fireEvent.click(element);
  });
}
function type(element: HTMLElement, value: string) {
  fireEvent.change(element, { target: { value } });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.save.mockResolvedValue({ ok: true, message: "Draft saved." });
  mocks.approve.mockResolvedValue({ ok: true, message: "Approved." });
  mocks.reject.mockResolvedValue({ ok: true, message: "Rejected." });
});

describe("fields and counters", () => {
  it("shows the saved wording with a character counter", () => {
    const saved = setup();
    expect(summary().value).toBe(saved.summary);
    expect(screen.getByText(`${saved.summary.length} of ${EDIT_LIMITS.summary} characters`)).toBeInTheDocument();
  });
  it("has one editor per strength, area and goal", () => {
    const saved = setup();
    expect(screen.getAllByTestId("item-editor")).toHaveLength(saved.strengths.length + saved.improvementAreas.length + saved.nextMonthGoals.length);
  });
  it("offers no control to add, reorder or edit evidence", () => {
    setup();
    const names = screen.getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent ?? "");
    expect(names.filter((n) => !/^Remove (strength|improvement area|goal) \d$/.test(n) && !["Save draft", "Approve", "Reject"].includes(n))).toEqual([]);
    expect(screen.queryByLabelText(/quote|evidence/i)).not.toBeInTheDocument();
  });
});

describe("remove, save and approve availability", () => {
  it("disables Remove at the minimum, and says why", () => {
    const saved = setup();
    // The fixture has exactly the minimum of goals and improvement areas.
    if (saved.nextMonthGoals.length === EDIT_LIMITS.nextMonthGoals.minItems) {
      expect(button("Remove goal 1")).toBeDisabled();
      expect(screen.getAllByText(/At least 2 must stay/).length).toBeGreaterThan(0);
    }
    if (saved.improvementAreas.length === EDIT_LIMITS.improvementAreas.minItems) expect(button("Remove improvement area 1")).toBeDisabled();
  });
  it("disables Save until something changes", () => {
    setup();
    expect(button("Save draft")).toBeDisabled();
    expect(screen.getByText("No unsaved changes.")).toBeInTheDocument();
    type(summary(), "A new summary.");
    expect(button("Save draft")).toBeEnabled();
    expect(screen.getByText("You have unsaved changes.")).toBeInTheDocument();
  });
  it("treats a whitespace-only difference as no change", () => {
    const saved = setup();
    type(summary(), `  ${saved.summary}   `);
    expect(button("Save draft")).toBeDisabled();
  });
  it("disables Save when a field is emptied, and refuses to open Approve", async () => {
    setup();
    type(summary(), "   ");
    expect(button("Save draft")).toBeDisabled();
    await click(button("Approve"));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(/Fill in every field/);
  });
  it("disables Approve for a stale draft and explains it, but leaves Reject and Save", () => {
    setup({ stale: true });
    expect(button("Approve")).toBeDisabled();
    expect(button("Reject")).toBeEnabled();
    expect(screen.getByRole("note")).toHaveTextContent(/can not be approved/);
    expect(screen.getByText(/Approve is unavailable/)).toBeInTheDocument();
  });
});

describe("confirmation", () => {
  it("asks before approving, with focus on Cancel, and calls nothing yet", async () => {
    setup();
    await click(button("Approve"));
    const dialog = screen.getByRole("alertdialog");
    expect(within(dialog).getByText("Approve this insight?")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();
    expect(mocks.approve).not.toHaveBeenCalled();
  });
  it("asks before rejecting", async () => {
    setup();
    await click(button("Reject"));
    expect(within(screen.getByRole("alertdialog")).getByText("Reject this draft?")).toBeInTheDocument();
    expect(mocks.reject).not.toHaveBeenCalled();
  });
  it("Cancel and Escape close it without calling anything", async () => {
    setup();
    await click(button("Approve"));
    await click(button("Cancel"));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    await click(button("Reject"));
    fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Escape" });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(mocks.approve).not.toHaveBeenCalled();
    expect(mocks.reject).not.toHaveBeenCalled();
  });
  it("names the approved insight it replaces", async () => {
    setup({ replaces: { approvedOn: "3 Dec 2026" } });
    await click(button("Approve"));
    expect(screen.getByRole("alertdialog")).toHaveTextContent("This replaces the insight approved on 3 Dec 2026");
  });
  it("says nothing about replacing when nothing is approved", async () => {
    setup();
    await click(button("Approve"));
    expect(screen.getByRole("alertdialog")).not.toHaveTextContent(/replaces/);
  });
});

describe("what is sent", () => {
  it("approve sends confirm: true and no content when nothing was edited", async () => {
    setup();
    await click(button("Approve"));
    await click(button("Yes, approve"));
    expect(mocks.approve).toHaveBeenCalledTimes(1);
    expect(mocks.approve).toHaveBeenCalledWith({ insightId: INSIGHT_ID, confirm: true });
  });
  it("approve sends the edited content when it was edited, and says so", async () => {
    const saved = setup();
    type(summary(), "Edited summary.");
    await click(button("Approve"));
    expect(screen.getByRole("alertdialog")).toHaveTextContent(/saved as part of approving/);
    await click(button("Yes, approve"));
    const sent = mocks.approve.mock.calls[0][0];
    expect(sent).toMatchObject({ insightId: INSIGHT_ID, confirm: true });
    expect(sent.content.summary).toBe("Edited summary.");
    expect(sent.content.strengths.map((s: { evidence: unknown }) => s.evidence)).toEqual(saved.strengths.map((s) => s.evidence));
  });
  it("reject sends only the id and confirm: true", async () => {
    setup();
    type(summary(), "Edited, then rejected.");
    await click(button("Reject"));
    expect(screen.getByRole("alertdialog")).toHaveTextContent(/edits will be discarded/);
    await click(button("Yes, reject"));
    expect(mocks.reject).toHaveBeenCalledWith({ insightId: INSIGHT_ID, confirm: true });
  });
  it("save sends content whose evidence equals the saved evidence, in order", async () => {
    const saved = setup();
    const title = screen.getAllByLabelText("Title")[0];
    type(title, "Reworded title");
    await click(button("Save draft"));
    const sent = mocks.save.mock.calls[0][0];
    expect(sent.insightId).toBe(INSIGHT_ID);
    expect(Object.keys(sent).sort()).toEqual(["content", "insightId"]);
    expect(sent.content.strengths[0].title).toBe("Reworded title");
    for (const key of ["strengths", "improvementAreas", "nextMonthGoals"] as const) {
      expect(sent.content[key].map((i: { evidence: unknown }) => i.evidence)).toEqual(saved[key].map((i) => i.evidence));
    }
  });
});

describe("results", () => {
  it("shows a success notice after saving, and keeps the text", async () => {
    setup();
    type(summary(), "Kept text.");
    await click(button("Save draft"));
    expect(screen.getByRole("status")).toHaveTextContent("Draft saved.");
    expect(summary().value).toBe("Kept text.");
  });
  it("shows a failure message and places field errors by path", async () => {
    mocks.save.mockResolvedValue(editFailure("invalid_content", [{ path: "summary", message: "This can not be empty." }, { path: "strengths[0].title", message: "This is too long." }]));
    setup();
    type(summary(), "Changed.");
    await click(button("Save draft"));
    expect(screen.getAllByRole("alert").map((a) => a.textContent)).toEqual(expect.arrayContaining([EDIT_MESSAGES.invalid_content, "This can not be empty.", "This is too long."]));
    expect(summary()).toHaveAttribute("aria-invalid", "true");
  });
  it("closes the confirmation and shows the message when approval is refused", async () => {
    mocks.approve.mockResolvedValue(editFailure("stale"));
    setup();
    await click(button("Approve"));
    await click(button("Yes, approve"));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(EDIT_MESSAGES.stale);
  });
  it("shows a generic message when the action throws", async () => {
    mocks.save.mockRejectedValue(new Error("SECRET"));
    setup();
    type(summary(), "Changed.");
    await click(button("Save draft"));
    expect(screen.getByRole("alert")).toHaveTextContent(EDIT_MESSAGES.unavailable);
    expect(document.body).not.toHaveTextContent("SECRET");
  });
  it("makes one call for a double click", async () => {
    const gate = deferred<{ ok: true; message: string }>();
    mocks.save.mockReturnValue(gate.promise);
    setup();
    type(summary(), "Changed.");
    const save = button("Save draft");
    await act(async () => {
      fireEvent.click(save);
      fireEvent.click(save);
    });
    expect(mocks.save).toHaveBeenCalledTimes(1);
    await act(async () => gate.resolve({ ok: true, message: "Draft saved." }));
  });
});

describe("the limits and messages", () => {
  it("EDIT_LIMITS matches the shared LIMITS", () => {
    expect(EDIT_LIMITS.summary).toBe(LIMITS.summary.max);
    for (const key of ["title", "detail", "goal", "rationale", "successMeasure"] as const) expect(EDIT_LIMITS[key], key).toBe(LIMITS[key].max);
    for (const key of ["strengths", "improvementAreas", "nextMonthGoals"] as const) {
      expect(EDIT_LIMITS[key], key).toEqual({ minItems: LIMITS[key].minItems, maxItems: LIMITS[key].maxItems });
    }
  });
  it("every issue code has a message that never contains content", () => {
    const codes = [
      "not_an_object", "missing_key", "unexpected_key", "wrong_type", "too_few_items", "too_many_items", "empty_text", "text_too_long",
      "content_too_large", "control_characters", "markup_not_allowed", "url_not_allowed", "email_not_allowed", "numeric_rating_claim",
      "invalid_month", "invalid_field", "invalid_quote", "evidence_month_unknown", "evidence_quote_required", "evidence_quote_not_allowed",
      "evidence_quote_too_short", "evidence_quote_not_found", "evidence_duplicate", "evidence_changed",
    ] as const;
    for (const code of codes) {
      const [found] = describeIssues([{ code, path: "summary" }]);
      expect(found.message, code).toMatch(/\S/);
      expect(found.path).toBe("summary");
    }
  });
  it("describes too-long text with the limit, and de-duplicates", () => {
    const found = describeIssues([
      { code: "text_too_long", path: "strengths[0].title" },
      { code: "text_too_long", path: "strengths[0].title" },
    ]);
    expect(found).toEqual([{ path: "strengths[0].title", message: `This is too long. The most allowed is ${LIMITS.title.max} characters.` }]);
  });
  it("describes item counts", () => {
    expect(describeIssues([{ code: "too_few_items", path: "strengths" }])[0].message).toBe(`Keep at least ${LIMITS.strengths.minItems}.`);
    expect(describeIssues([{ code: "too_many_items", path: "nextMonthGoals" }])[0].message).toBe(`Keep at most ${LIMITS.nextMonthGoals.maxItems}.`);
  });
});
