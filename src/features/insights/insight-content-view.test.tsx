import { fireEvent, render, screen, within } from "@testing-library/react";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { REVIEWS, validContent } from "@insight-shared/testing/fixtures.ts";
import type { Review } from "@/types/performance";

import { InsightContentView } from "./insight-content-view";
import { buildInsightView, type InsightView } from "./insight-view";
import type { InsightRow } from "./queries";

const EMPLOYEE_ID = "e0000000-0000-4000-8000-000000000001";

function appReviews(overrides: Partial<Record<string, string>> = {}): Review[] {
  return REVIEWS.map((review, index) => ({
    id: `d0000000-0000-4000-8000-00000000000${index}`,
    employeeId: EMPLOYEE_ID,
    month: review.month as Review["month"],
    scores: {
      outputQuality: review.output_quality as 1 | 2 | 3 | 4 | 5,
      attendance: review.attendance as 1 | 2 | 3 | 4 | 5,
      teamwork: review.teamwork as 1 | 2 | 3 | 4 | 5,
    },
    feedback: overrides[review.month] ?? review.feedback,
  }));
}

function view(content: unknown = validContent(), reviews = appReviews()): InsightView {
  const row: InsightRow = {
    id: "66666666-6666-4666-8666-666666666666",
    employeeId: EMPLOYEE_ID,
    status: "draft",
    content: content as InsightRow["content"],
    sourceReviewCount: 4,
    sourceFirstMonth: "2026-01-01",
    sourceLastMonth: "2026-04-01",
    staleAt: null,
    approvedAt: null,
    createdAt: "2026-12-18T12:00:00+00:00",
  };
  const built = buildInsightView(row, EMPLOYEE_ID, reviews);
  if (!built.ok) throw new Error(built.problem);
  return built.view;
}

function evidenceItems() {
  return screen.getAllByTestId("evidence");
}

describe("the insight's content", () => {
  it("shows the summary, strengths, improvement areas and next-month goals under headings", () => {
    render(<InsightContentView view={view()} />);
    for (const heading of ["Summary", "Strengths", "Improvement areas", "Goals for next month"]) {
      expect(screen.getByRole("heading", { level: 3, name: heading })).toBeInTheDocument();
    }
    expect(screen.getByText(validContent().summary)).toBeInTheDocument();
    expect(screen.getByText("Clear documentation")).toBeInTheDocument();
    expect(screen.getByText("Estimates and handovers")).toBeInTheDocument();
    expect(screen.getByText("Add a short handover note to every task that changes owner.")).toBeInTheDocument();
  });

  it("shows each goal's rationale and how to tell it was met", () => {
    render(<InsightContentView view={view()} />);
    expect(screen.getByText("Incomplete handover notes were raised in March.")).toBeInTheDocument();
    expect(screen.getAllByText(/How to tell it was met:/)).toHaveLength(2);
  });

  it("lists every strength, area and goal", () => {
    render(<InsightContentView view={view()} />);
    expect(screen.getAllByRole("listitem").length).toBeGreaterThanOrEqual(2 + 1 + 2);
  });
});

describe("evidence the manager can inspect", () => {
  it("shows the source month and field for every reference", () => {
    render(<InsightContentView view={view()} />);
    const items = evidenceItems();
    expect(items).toHaveLength(2 + 3 + 2 + 1 + 2);
    const first = items[0];
    expect(within(first).getByText("Jan 2026")).toBeInTheDocument();
    expect(within(first).getByText("Manager feedback")).toBeInTheDocument();
  });

  it("uses a native disclosure, closed until opened, so it needs no script and works by keyboard", () => {
    render(<InsightContentView view={view()} />);
    const first = evidenceItems()[0] as HTMLDetailsElement;
    expect(first.tagName).toBe("DETAILS");
    expect(first.open).toBe(false);
    expect(within(first).getByText(/Delivered the onboarding checklist/).closest("details")).toBe(first);
    fireEvent.click(first.querySelector("summary")!);
  });

  it("shows the original feedback with the quoted words marked", () => {
    render(<InsightContentView view={view()} />);
    const first = evidenceItems()[0];
    const marked = first.querySelector("mark");
    expect(marked).toHaveTextContent("documented every step clearly");
    expect(first.querySelector("blockquote")).toHaveTextContent(
      "Delivered the onboarding checklist on time and documented every step clearly. Needs to ask for help sooner when blocked.",
    );
  });

  it("explains what is marked", () => {
    render(<InsightContentView view={view()} />);
    expect(within(evidenceItems()[0]).getByText(/The words the insight relied on are marked/)).toBeInTheDocument();
  });

  it("links to the original review in full", () => {
    render(<InsightContentView view={view()} />);
    const link = within(evidenceItems()[0]).getByRole("link", { name: "Open the Jan 2026 review" });
    expect(link).toHaveAttribute("href", `/manager/employees/${EMPLOYEE_ID}/review/2026-01`);
  });

  it("shows the original score for a score reference, as the source and not as a claim", () => {
    render(<InsightContentView view={view()} />);
    const score = evidenceItems().find((el) => /Original score/.test(el.textContent ?? ""))!;
    expect(score).toBeDefined();
    expect(score).toHaveTextContent(/Original score, (Mar|Apr|Feb) 2026:/);
    expect(score).toHaveTextContent(/(Output Quality|Attendance|Teamwork) \d of 5/);
  });

  it("warns when the review has changed since, and shows the text as it stands now", () => {
    render(<InsightContentView view={view(validContent(), appReviews({ "2026-01": "A completely rewritten review of the first month." }))} />);
    const first = evidenceItems()[0];
    expect(first).toHaveTextContent("Review changed");
    expect(within(first).getByRole("note")).toHaveTextContent(/has changed since the insight was generated/);
    expect(first.querySelector("mark")).toBeNull();
    expect(first.querySelector("blockquote")).toHaveTextContent("A completely rewritten review of the first month.");
  });

  it("says so when the review for that month is gone", () => {
    render(<InsightContentView view={view(validContent(), appReviews().filter((r) => r.month !== "2026-01"))} />);
    expect(within(evidenceItems()[0]).getByText(/no saved review for Jan 2026 any more/)).toBeInTheDocument();
  });
});

describe("generated text is only ever shown as text", () => {
  /** Content that passes the shared validator but is hostile if misrendered is not possible,
   *  so the view is built directly: the component must still be safe on its own. */
  function hostileView(): InsightView {
    const safe = view();
    return {
      ...safe,
      summary: "<img src=x onerror=alert(1)> <script>window.pwned = 1</script>",
      strengths: [
        {
          title: '"><svg onload=alert(1)>',
          detail: "<b>bold?</b> [link](javascript:alert(1))",
          evidence: [
            {
              ...safe.strengths[0].evidence[0],
              source: { kind: "feedback", before: "<script>x</script> ", quote: "<mark>fake</mark>", after: " <iframe src=//evil></iframe>", found: true },
            },
          ],
        },
      ],
    };
  }

  it("renders markup as visible text, creating no elements from it", () => {
    const { container } = render(<InsightContentView view={hostileView()} />);
    // The component's own icons are <svg>; none of the HOSTILE text became an element.
    expect(container.querySelector("script, img, iframe, b, a[href^='javascript']")).toBeNull();
    expect(container.querySelector("svg[onload], [onerror], [onload]")).toBeNull();
    expect(screen.getByText(/<img src=x onerror=alert\(1\)>/)).toBeInTheDocument();
    expect(screen.getByText(/"><svg onload=alert\(1\)>/)).toBeInTheDocument();
    expect((window as unknown as { pwned?: number }).pwned).toBeUndefined();
  });

  it("highlights by splitting the text, never by building markup from the quote", () => {
    // hostileView() has exactly one strength, with one piece of evidence: one <mark>.
    const { container } = render(<InsightContentView view={{ ...hostileView(), improvementAreas: [], nextMonthGoals: [] }} />);
    const marks = container.querySelectorAll("mark");
    expect(marks).toHaveLength(1);
    // The quote is inside the one <mark> as TEXT: it created no element of its own.
    expect(marks[0]).toHaveTextContent("<mark>fake</mark>");
    expect(marks[0].children).toHaveLength(0);
    expect(container.querySelector("mark mark")).toBeNull();
  });

  it("does not use dangerouslySetInnerHTML anywhere in the insight components (code, not comments)", async () => {
    const { readFileSync, readdirSync } = await import("node:fs");
    const { join } = await import("node:path");
    const dir = join(process.cwd(), "src/features/insights");
    const files = readdirSync(dir).filter((n) => /\.tsx?$/.test(n) && !/\.test\./.test(n));
    expect(files.length).toBeGreaterThan(5);
    for (const name of files) {
      const source = ts.createSourceFile(name, readFileSync(join(dir, name), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      const uses: string[] = [];
      const visit = (node: ts.Node) => {
        if (ts.isIdentifier(node) && ["dangerouslySetInnerHTML", "innerHTML", "outerHTML", "insertAdjacentHTML"].includes(node.text)) uses.push(node.text);
        ts.forEachChild(node, visit);
      };
      visit(source);
      expect(uses, name).toEqual([]);
    }
  });
});
