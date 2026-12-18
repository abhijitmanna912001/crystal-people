import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { REVIEWS, validContent } from "@insight-shared/testing/fixtures.ts";
import type { Review } from "@/types/performance";

const mocks = vi.hoisted(() => ({
  getLatestInsight: vi.fn(),
  getApprovedInsightMeta: vi.fn(),
  getInsightProvenance: vi.fn(),
  getGenerationStatus: vi.fn(),
  getInsightCurrency: vi.fn(),
  refresh: vi.fn(),
  generateInsight: vi.fn(),
  saveInsightDraft: vi.fn(),
  approveInsight: vi.fn(),
  rejectInsight: vi.fn(),
}));
vi.mock("./queries", () => ({
  getLatestInsight: mocks.getLatestInsight,
  getApprovedInsightMeta: mocks.getApprovedInsightMeta,
  getInsightProvenance: mocks.getInsightProvenance,
  getGenerationStatus: mocks.getGenerationStatus,
  getInsightCurrency: mocks.getInsightCurrency,
}));
vi.mock("./actions", () => ({
  generateInsight: mocks.generateInsight,
  saveInsightDraft: mocks.saveInsightDraft,
  approveInsight: mocks.approveInsight,
  rejectInsight: mocks.rejectInsight,
}));
vi.mock("next/navigation", async () => {
  const actual = await vi.importActual<typeof import("next/navigation")>("next/navigation");
  return {
    ...actual,
    useRouter: () => ({ refresh: mocks.refresh }),
    // The real one rethrows Next.js control flow (a redirect). The tests mark that with a digest.
    unstable_rethrow: (error: unknown) => {
      if (typeof error === "object" && error !== null && (error as { digest?: string }).digest === "NEXT_REDIRECT") throw error;
    },
  };
});

import { InsightPanelSkeleton } from "./insight-panel";
import { ManagerInsightSection } from "./insight-panel-section";
import type { InsightRow } from "./queries";

const EMPLOYEE_ID = "e0000000-0000-4000-8000-000000000001";

function appReviews(count = REVIEWS.length): Review[] {
  return REVIEWS.slice(0, count).map((review, index) => ({
    id: `d0000000-0000-4000-8000-00000000000${index}`,
    employeeId: EMPLOYEE_ID,
    month: review.month as Review["month"],
    scores: { outputQuality: 3, attendance: 3, teamwork: 3 },
    feedback: review.feedback,
  }));
}

function row(overrides: Partial<InsightRow> = {}): InsightRow {
  return {
    id: "66666666-6666-4666-8666-666666666666",
    employeeId: EMPLOYEE_ID,
    status: "draft",
    content: validContent() as unknown as InsightRow["content"],
    sourceReviewCount: 4,
    sourceFirstMonth: "2026-01-01",
    sourceLastMonth: "2026-04-01",
    staleAt: null,
    approvedAt: null,
    createdAt: "2026-12-18T12:00:00+00:00",
    ...overrides,
  };
}

async function renderSection(reviews = appReviews()) {
  render(await ManagerInsightSection({ employeeId: EMPLOYEE_ID, reviews }));
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getLatestInsight.mockResolvedValue(null);
  mocks.getApprovedInsightMeta.mockResolvedValue(null);
  mocks.getInsightProvenance.mockResolvedValue(null);
  mocks.getGenerationStatus.mockResolvedValue(null);
  mocks.getInsightCurrency.mockResolvedValue(true);
});

describe("the panel, with no insight yet", () => {
  it("has a heading, says it is AI-written, and offers to generate", async () => {
    await renderSection();
    expect(screen.getByRole("heading", { level: 2, name: "AI performance insights" })).toBeInTheDocument();
    expect(screen.getByText(/Written by an AI from this employee's saved monthly reviews/)).toBeInTheDocument();
    expect(screen.getByText(/never gives or\s+changes a score/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Generate insights" })).toBeEnabled();
    expect(screen.getByText("No insight has been generated for this employee yet.")).toBeInTheDocument();
    expect(screen.queryByTestId("insight")).not.toBeInTheDocument();
  });

  it("asks for the manager's own insight by employee id", async () => {
    await renderSection();
    expect(mocks.getLatestInsight).toHaveBeenCalledWith(EMPLOYEE_ID);
  });
});

describe("the minimum-review requirement", () => {
  it.each([0, 1])("disables generation and explains it with %i saved reviews", async (count) => {
    await renderSection(appReviews(count));
    expect(screen.getByRole("button", { name: "Generate insights" })).toBeDisabled();
    expect(screen.getByText(`Needs at least 2 saved reviews. This employee has ${count}.`)).toBeInTheDocument();
  });

  it("enables generation with two", async () => {
    await renderSection(appReviews(2));
    expect(screen.getByRole("button", { name: "Generate insights" })).toBeEnabled();
  });
});

describe("a draft insight", () => {
  beforeEach(() => mocks.getLatestInsight.mockResolvedValue(row()));

  it("is labelled as an AI draft that is not approved, in the badge and in a sentence", async () => {
    await renderSection();
    expect(screen.getByTestId("insight-status")).toHaveTextContent("AI draft · not approved");
    expect(screen.getByText("This is an AI-generated draft and has not been approved. The employee can not see it.")).toBeInTheDocument();
  });

  it("says how many reviews and which months it is based on", async () => {
    await renderSection();
    expect(screen.getByText("Based on 4 saved reviews, January 2026 to April 2026.")).toBeInTheDocument();
  });

  it("shows the content with evidence", async () => {
    await renderSection();
    const insight = screen.getByTestId("insight");
    expect(within(insight).getByText(validContent().summary)).toBeInTheDocument();
    expect(within(insight).getAllByTestId("evidence").length).toBeGreaterThan(0);
  });

  it("offers 'Generate again' instead of 'Generate insights'", async () => {
    await renderSection();
    expect(screen.getByRole("button", { name: "Generate again" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Generate insights" })).not.toBeInTheDocument();
  });

  it("warns when a review changed after it was generated", async () => {
    mocks.getLatestInsight.mockResolvedValue(row({ staleAt: "2026-12-19T00:00:00+00:00" }));
    await renderSection();
    expect(screen.getByRole("note")).toHaveTextContent(/A review changed after this draft was generated/);
  });

  it("does not show the stale warning for a current insight", async () => {
    await renderSection();
    expect(screen.queryByText(/A review changed after this draft was generated/)).not.toBeInTheDocument();
  });
});

describe("insights in other states are shown, but not as drafts", () => {
  it("an approved insight is labelled approved and carries no 'not approved' text", async () => {
    mocks.getLatestInsight.mockResolvedValue(row({ status: "approved" }));
    await renderSection();
    expect(screen.getByTestId("insight-status")).toHaveTextContent("Approved");
    expect(screen.queryByText(/has not been approved/)).not.toBeInTheDocument();
  });

  it("a rejected draft is labelled rejected", async () => {
    mocks.getLatestInsight.mockResolvedValue(row({ status: "rejected" }));
    await renderSection();
    expect(screen.getByTestId("insight-status")).toHaveTextContent("Rejected draft");
  });
});

describe("a draft is editable", () => {
  beforeEach(() => mocks.getLatestInsight.mockResolvedValue(row()));
  it("shows the editor with Save, Approve and Reject", async () => {
    await renderSection();
    expect(screen.getByRole("form", { name: "Edit the AI-generated draft" })).toBeInTheDocument();
    for (const name of ["Save draft", "Approve", "Reject"]) expect(screen.getByRole("button", { name })).toBeInTheDocument();
  });
  it("disables Approve when the draft is stale", async () => {
    mocks.getLatestInsight.mockResolvedValue(row({ staleAt: "2026-12-19T00:00:00+00:00" }));
    await renderSection();
    expect(screen.getByRole("button", { name: "Approve" })).toBeDisabled();
  });
  it("tells the confirmation which approved insight it replaces", async () => {
    mocks.getApprovedInsightMeta.mockResolvedValue({ id: "77777777-7777-4777-8777-777777777777", stale: false, approvedAt: "2026-12-03T10:00:00+00:00" });
    await renderSection();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(screen.getByRole("alertdialog")).toHaveTextContent("approved on December 3, 2026");
  });
  it("does not claim a replacement when the approved insight is stale (the employee can not see it)", async () => {
    mocks.getApprovedInsightMeta.mockResolvedValue({ id: "77777777-7777-4777-8777-777777777777", stale: true, approvedAt: "2026-12-03T10:00:00+00:00" });
    await renderSection();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(screen.getByRole("alertdialog")).not.toHaveTextContent(/replaces/);
  });
  it("still shows the editor if the replacement lookup fails", async () => {
    mocks.getApprovedInsightMeta.mockRejectedValue(new Error("down"));
    await renderSection();
    expect(screen.getByRole("form", { name: "Edit the AI-generated draft" })).toBeInTheDocument();
  });
});
describe("an approved insight is read-only", () => {
  beforeEach(() => {
    mocks.getLatestInsight.mockResolvedValue(row({ status: "approved", approvedAt: "2026-12-18T12:00:00+00:00" }));
    mocks.getInsightProvenance.mockResolvedValue({ createdByName: "Marcus Hale", approvedByName: "Marcus Hale" });
  });
  it("has no editor and no edit, approve or reject controls", async () => {
    await renderSection();
    expect(screen.queryByRole("form", { name: "Edit the AI-generated draft" })).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    for (const name of ["Save draft", "Approve", "Reject"]) expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
  });
  it("says who approved it, and when, and that it can not be edited", async () => {
    await renderSection();
    expect(screen.getByTestId("insight-status")).toHaveTextContent("Approved");
    expect(screen.getByText(/December 18, 2026/)).toBeInTheDocument();
    expect(screen.getByText(/by Marcus Hale/)).toBeInTheDocument();
    expect(screen.getByText(/can not be edited/)).toBeInTheDocument();
  });
  it("still shows the content and evidence", async () => {
    await renderSection();
    expect(screen.getByText(validContent().summary)).toBeInTheDocument();
  });
  it("still renders if the approver name can not be read", async () => {
    mocks.getInsightProvenance.mockRejectedValue(new Error("down"));
    await renderSection();
    expect(screen.getByTestId("insight-status")).toHaveTextContent("Approved");
  });
});
describe("a rejected draft", () => {
  it("has no editor and says the employee never saw it", async () => {
    mocks.getLatestInsight.mockResolvedValue(row({ status: "rejected" }));
    await renderSection();
    expect(screen.queryByRole("form", { name: "Edit the AI-generated draft" })).not.toBeInTheDocument();
    expect(screen.getByText(/The employee never saw it/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
  });
});
const STATUS_NOW = Date.parse("2026-12-18T12:00:00.000Z");
const statusAgo = (seconds: number) => new Date(STATUS_NOW - seconds * 1000).toISOString();
const statusRow = (overrides: Record<string, unknown> = {}) => ({
  serverNow: new Date(STATUS_NOW).toISOString(),
  lastStartedAt: null,
  lastStatus: null,
  lastErrorCode: null,
  lastInputTokens: null,
  lastOutputTokens: null,
  lastLatencyMs: null,
  lastProviderRequests: null,
  runningSince: null,
  attempts24h: 0,
  inputTokens24h: 0,
  outputTokens24h: 0,
  providerRequests24h: 0,
  failed24h: 0,
  ...overrides,
});
const STALE = "2026-12-19T00:00:00+00:00";

describe("a stale draft", () => {
  beforeEach(() => mocks.getLatestInsight.mockResolvedValue(row({ staleAt: STALE })));
  it("is labelled out of date, and Approve is disabled", async () => {
    await renderSection();
    expect(screen.getByTestId("insight-status")).toHaveTextContent("AI draft · not approved · out of date");
    expect(screen.getByRole("button", { name: "Approve" })).toBeDisabled();
    expect(screen.getByRole("note")).toHaveTextContent(/can not be approved/);
  });
  it("is treated as stale when the database says the reviews no longer match, though nothing marked it", async () => {
    mocks.getLatestInsight.mockResolvedValue(row({ staleAt: null }));
    mocks.getInsightCurrency.mockResolvedValue(false);
    await renderSection();
    expect(screen.getByTestId("insight-status")).toHaveTextContent("out of date");
    expect(screen.getByRole("button", { name: "Approve" })).toBeDisabled();
    expect(mocks.getInsightCurrency).toHaveBeenCalledWith("66666666-6666-4666-8666-666666666666");
  });
  it("is not asked about when it is already marked stale", async () => {
    await renderSection();
    expect(mocks.getInsightCurrency).not.toHaveBeenCalled();
  });
  it("is current when the database says so", async () => {
    mocks.getLatestInsight.mockResolvedValue(row({ staleAt: null }));
    await renderSection();
    expect(screen.getByTestId("insight-status")).not.toHaveTextContent("out of date");
    expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled();
  });
  it("is still shown, as current, if the currency check fails (the database refuses a stale approval anyway)", async () => {
    mocks.getLatestInsight.mockResolvedValue(row({ staleAt: null }));
    mocks.getInsightCurrency.mockRejectedValue(new Error("down"));
    await renderSection();
    expect(screen.getByRole("form", { name: "Edit the AI-generated draft" })).toBeInTheDocument();
  });
  it("offers 'Generate again', and a draft that is current does not", async () => {
    await renderSection();
    expect(screen.getByRole("button", { name: "Generate again" })).toBeEnabled();
    mocks.getLatestInsight.mockResolvedValue(row({ staleAt: null }));
    document.body.innerHTML = "";
    await renderSection();
    expect(screen.getByRole("button", { name: "Generate again" })).toBeDisabled();
    expect(screen.getByTestId("generate-hint")).toHaveTextContent(/Nothing to generate/);
  });
  it("warns before replacing it, and names unsaved edits, without ever calling the action until confirmed", async () => {
    await renderSection();
    fireEvent.change(screen.getByLabelText("Summary"), { target: { value: "My careful edit that is not saved." } });
    fireEvent.click(screen.getByRole("button", { name: "Generate again" }));
    const dialog = screen.getByRole("alertdialog", { name: "Replace the current draft?" });
    expect(dialog).toHaveTextContent("You have edits that are not saved. They will be lost.");
    expect(mocks.generateInsight).not.toHaveBeenCalled();
    // Keeping them: the text is still in the editor.
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep editing" }));
    expect((screen.getByLabelText("Summary") as HTMLTextAreaElement).value).toBe("My careful edit that is not saved.");
    expect(mocks.generateInsight).not.toHaveBeenCalled();
  });
  it("shows no unsaved-edit warning when nothing was edited, and sends one request once confirmed", async () => {
    mocks.generateInsight.mockResolvedValue({ ok: true, kind: "created", message: "Draft created." });
    await renderSection();
    fireEvent.click(screen.getByRole("button", { name: "Generate again" }));
    expect(screen.queryByTestId("unsaved-warning")).not.toBeInTheDocument();
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Replace draft" })));
    expect(mocks.generateInsight).toHaveBeenCalledTimes(1);
    expect(mocks.generateInsight).toHaveBeenCalledWith({ employeeId: EMPLOYEE_ID });
  });
  it("tells the employee-facing consequence: a current approved insight stays visible, a stale one is already hidden", async () => {
    mocks.getApprovedInsightMeta.mockResolvedValue({ id: "77777777-7777-4777-8777-777777777777", stale: false, approvedAt: "2026-12-03T10:00:00+00:00" });
    await renderSection();
    fireEvent.click(screen.getByRole("button", { name: "Generate again" }));
    expect(screen.getByRole("alertdialog")).toHaveTextContent("stays visible to the employee until you approve the new one");
    document.body.innerHTML = "";
    mocks.getApprovedInsightMeta.mockResolvedValue({ id: "77777777-7777-4777-8777-777777777777", stale: true, approvedAt: "2026-12-03T10:00:00+00:00" });
    await renderSection();
    fireEvent.click(screen.getByRole("button", { name: "Generate again" }));
    expect(screen.getByRole("alertdialog")).toHaveTextContent("already hidden from the employee");
  });
});

describe("a stale approved insight", () => {
  beforeEach(() => {
    mocks.getLatestInsight.mockResolvedValue(row({ status: "approved", approvedAt: "2026-12-18T12:00:00+00:00", staleAt: STALE }));
    mocks.getInsightProvenance.mockResolvedValue({ createdByName: "Marcus Hale", approvedByName: "Marcus Hale" });
  });
  it("is labelled out of date and says the employee no longer sees it", async () => {
    await renderSection();
    expect(screen.getByTestId("insight-status")).toHaveTextContent("Approved · out of date");
    expect(screen.getByTestId("approval-note")).toHaveTextContent(/out of date and is no longer shown to the employee/);
    expect(screen.queryByText(/The employee can see this insight/)).not.toBeInTheDocument();
  });
  it("still has no editing controls, and can be regenerated", async () => {
    await renderSection();
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Generate again" })).toBeEnabled();
  });
  it("needs no confirmation to regenerate (there is no draft to replace)", async () => {
    mocks.generateInsight.mockResolvedValue({ ok: true, kind: "created", message: "Draft created." });
    await renderSection();
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Generate again" })));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(mocks.generateInsight).toHaveBeenCalledTimes(1);
  });
  it("a current approved insight says the employee can see it, and does not offer to generate", async () => {
    mocks.getLatestInsight.mockResolvedValue(row({ status: "approved", approvedAt: "2026-12-18T12:00:00+00:00", staleAt: null }));
    await renderSection();
    expect(screen.getByTestId("insight-status")).not.toHaveTextContent("out of date");
    expect(screen.getByTestId("approval-note")).toHaveTextContent("The employee can see this insight");
    expect(screen.getByRole("button", { name: "Generate again" })).toBeDisabled();
  });
  it("an approved insight the database finds out of date is treated as stale", async () => {
    mocks.getLatestInsight.mockResolvedValue(row({ status: "approved", approvedAt: "2026-12-18T12:00:00+00:00", staleAt: null }));
    mocks.getInsightCurrency.mockResolvedValue(false);
    await renderSection();
    expect(screen.getByTestId("insight-status")).toHaveTextContent("Approved · out of date");
  });
});

describe("a rejected insight is never offered as current", () => {
  it("can always be regenerated and is not asked about", async () => {
    mocks.getLatestInsight.mockResolvedValue(row({ status: "rejected" }));
    await renderSection();
    expect(screen.getByRole("button", { name: "Generate again" })).toBeEnabled();
    expect(mocks.getInsightCurrency).not.toHaveBeenCalled();
  });
});

describe("generation status in the panel", () => {
  it("shows a run in progress when the manager comes back, disables generating, and offers no stale 'running' for an old one", async () => {
    mocks.getLatestInsight.mockResolvedValue(null);
    mocks.getGenerationStatus.mockResolvedValue(statusRow({ runningSince: statusAgo(30), lastStartedAt: statusAgo(30), lastStatus: "running" }));
    await renderSection();
    expect(screen.getByTestId("generation-running")).toHaveTextContent("started 30 seconds ago");
    expect(screen.getByRole("button", { name: /Generating/ })).toBeDisabled();
  });
  it("does not say it is running when the run has outlived the limit; it says it stopped, and generating is allowed", async () => {
    mocks.getLatestInsight.mockResolvedValue(null);
    mocks.getGenerationStatus.mockResolvedValue(statusRow({ runningSince: statusAgo(400), lastStartedAt: statusAgo(400), lastStatus: "running" }));
    await renderSection();
    expect(screen.queryByTestId("generation-running")).not.toBeInTheDocument();
    expect(screen.getByTestId("generation-failed")).toHaveTextContent("did not finish");
    expect(screen.getByRole("button", { name: "Generate insights" })).toBeEnabled();
  });
  it("does not say it is running after a failure", async () => {
    mocks.getLatestInsight.mockResolvedValue(null);
    mocks.getGenerationStatus.mockResolvedValue(statusRow({ lastStartedAt: statusAgo(200), lastStatus: "failed", lastErrorCode: "http_5xx" }));
    await renderSection();
    expect(screen.queryByTestId("generation-running")).not.toBeInTheDocument();
    expect(screen.getByTestId("generation-failed")).toHaveTextContent("The AI service was not available.");
    expect(screen.getByRole("button", { name: "Generate insights" })).toBeEnabled();
  });
  it("shows the cooldown remaining, from the database's figure, and disables generating", async () => {
    mocks.getLatestInsight.mockResolvedValue(null);
    mocks.getGenerationStatus.mockResolvedValue(statusRow({ lastStartedAt: statusAgo(20), lastStatus: "failed", lastErrorCode: "http_5xx" }));
    await renderSection();
    expect(screen.getByRole("button", { name: "Generate insights" })).toBeDisabled();
    expect(screen.getByTestId("generate-hint")).toHaveTextContent("in 40 seconds");
  });
  it("disables generating at the daily cap", async () => {
    mocks.getLatestInsight.mockResolvedValue(null);
    mocks.getGenerationStatus.mockResolvedValue(statusRow({ attempts24h: 30 }));
    await renderSection();
    expect(screen.getByRole("button", { name: "Generate insights" })).toBeDisabled();
    expect(screen.getByTestId("generate-hint")).toHaveTextContent("all 30 of today's generations");
  });
  it("shows usage counts without any review text or content", async () => {
    mocks.getLatestInsight.mockResolvedValue(row());
    mocks.getGenerationStatus.mockResolvedValue(statusRow({ attempts24h: 3, inputTokens24h: 5000, outputTokens24h: 900, providerRequests24h: 3 }));
    await renderSection();
    expect(screen.getByTestId("generation-usage")).toHaveTextContent("3 of 30");
    expect(screen.getByTestId("generation-usage")).toHaveTextContent("5,000 in, 900 out");
  });
  it("a failing status read never breaks the panel: the insight still shows and nothing is blocked", async () => {
    mocks.getLatestInsight.mockResolvedValue(row({ staleAt: STALE }));
    mocks.getGenerationStatus.mockRejectedValue(new Error("down SECRET-DETAIL"));
    await renderSection();
    expect(screen.getByTestId("insight")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Generate again" })).toBeEnabled();
    expect(document.body).not.toHaveTextContent("SECRET-DETAIL");
  });
  it("lets a redirect through from the status read", async () => {
    mocks.getGenerationStatus.mockRejectedValue(Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT" }));
    await expect(ManagerInsightSection({ employeeId: EMPLOYEE_ID, reviews: appReviews() })).rejects.toThrow("NEXT_REDIRECT");
  });
});
describe("problems stay inside the panel", () => {
  it("stored content that fails the content checks is not shown, and says so", async () => {
    mocks.getLatestInsight.mockResolvedValue(row({ content: { summary: "She scored 5/5" } as InsightRow["content"] }));
    await renderSection();
    expect(screen.getByRole("alert")).toHaveTextContent(/can not be shown because it does not pass the content checks/);
    expect(screen.queryByTestId("insight")).not.toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("She scored 5/5");
    // Generating is still possible.
    expect(screen.getByRole("button", { name: "Generate insights" })).toBeEnabled();
  });

  it("a failing read shows a notice instead of breaking the page", async () => {
    mocks.getLatestInsight.mockRejectedValue(new Error("Could not load the AI insight. SECRET-DETAIL"));
    await renderSection();
    expect(screen.getByRole("alert")).toHaveTextContent("The saved insight could not be loaded right now. Reload the page to try again.");
    expect(document.body).not.toHaveTextContent("SECRET-DETAIL");
    expect(screen.getByRole("button", { name: "Generate insights" })).toBeInTheDocument();
  });

  it("lets a redirect (for example to sign-in) through instead of swallowing it", async () => {
    mocks.getLatestInsight.mockRejectedValue(Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT" }));
    await expect(ManagerInsightSection({ employeeId: EMPLOYEE_ID, reviews: appReviews() })).rejects.toThrow("NEXT_REDIRECT");
  });
});

describe("InsightPanelSkeleton", () => {
  it("announces loading once", () => {
    render(<InsightPanelSkeleton />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading AI insights…");
  });
});
