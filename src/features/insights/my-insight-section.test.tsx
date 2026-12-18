import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { REVIEWS, validContent } from "@insight-shared/testing/fixtures.ts";
import type { Review } from "@/types/performance";

const mocks = vi.hoisted(() => ({ getMyApprovedInsight: vi.fn(), getMyReviews: vi.fn() }));
vi.mock("./my-insight-queries", () => ({ getMyApprovedInsight: mocks.getMyApprovedInsight }));
vi.mock("@/features/reviews/queries", () => ({ getMyReviews: mocks.getMyReviews }));
vi.mock("next/navigation", async () => {
  const actual = await vi.importActual<typeof import("next/navigation")>("next/navigation");
  return {
    ...actual,
    unstable_rethrow: (error: unknown) => {
      if (typeof error === "object" && error !== null && (error as { digest?: string }).digest === "NEXT_REDIRECT") throw error;
    },
  };
});

import type { InsightSource } from "./insight-view";
import { MyInsightSection } from "./my-insight-section";

const reviews = REVIEWS.map((review, index) => ({
  id: `d0000000-0000-4000-8000-00000000000${index}`,
  employeeId: "e0000000-0000-4000-8000-000000000001",
  month: review.month as Review["month"],
  scores: { outputQuality: review.output_quality, attendance: review.attendance, teamwork: review.teamwork },
  feedback: review.feedback,
})) as Review[];
const row = (overrides: Partial<InsightSource> = {}): InsightSource => ({
  id: "my-insight",
  status: "approved",
  content: validContent() as unknown as InsightSource["content"],
  sourceReviewCount: 4,
  sourceFirstMonth: "2026-01-01",
  sourceLastMonth: "2026-04-01",
  staleAt: null,
  approvedAt: "2026-12-18T12:00:00+00:00",
  ...overrides,
});
const renderSection = async () => render(await MyInsightSection());

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getMyReviews.mockResolvedValue(reviews);
  mocks.getMyApprovedInsight.mockResolvedValue(row());
});

describe("MyInsightSection", () => {
  it("takes no props: nothing from the request can choose whose insight it is", () => {
    expect(MyInsightSection.length).toBe(0);
  });
  it("shows the approved insight", async () => {
    await renderSection();
    expect(screen.getByTestId("my-insight")).toBeInTheDocument();
    expect(screen.getByText(validContent().summary)).toBeInTheDocument();
  });
  it("shows the neutral message when none is shared", async () => {
    mocks.getMyApprovedInsight.mockResolvedValue(null);
    await renderSection();
    expect(screen.getByText("No insight has been shared with you yet.")).toBeInTheDocument();
  });
  it.each([
    ["a stale insight", { staleAt: "2026-12-19T00:00:00+00:00" }],
    ["a draft", { status: "draft" as const }],
    ["a rejected one", { status: "rejected" as const }],
    ["a superseded one", { status: "superseded" as const }],
    ["content that fails the checks", { content: { summary: "x" } as InsightSource["content"] }],
  ])("shows the neutral message, not the insight, for %s", async (_label, overrides) => {
    mocks.getMyApprovedInsight.mockResolvedValue(row(overrides));
    await renderSection();
    expect(screen.getByText("No insight has been shared with you yet.")).toBeInTheDocument();
    expect(screen.queryByTestId("my-insight")).not.toBeInTheDocument();
  });
  it("shows the neutral message when the evidence no longer matches the reviews", async () => {
    mocks.getMyReviews.mockResolvedValue(reviews.map((r, i) => (i === 0 ? { ...r, feedback: "Rewritten." } : r)));
    await renderSection();
    expect(screen.getByText("No insight has been shared with you yet.")).toBeInTheDocument();
  });
  it("a failing read shows a notice, without detail, and does not throw", async () => {
    mocks.getMyApprovedInsight.mockRejectedValue(new Error("Could not load your insight. SECRET-DETAIL"));
    await renderSection();
    expect(screen.getByRole("status")).toHaveTextContent("could not be loaded");
    expect(document.body).not.toHaveTextContent("SECRET-DETAIL");
  });
  it("lets a redirect (for example to sign-in) through", async () => {
    mocks.getMyApprovedInsight.mockRejectedValue(Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT" }));
    await expect(MyInsightSection()).rejects.toThrow("NEXT_REDIRECT");
  });
});
