// The generate button's rules about cost and safety: the live cooldown, the daily
// allowance, a run already in progress, and the confirmation before an
// out-of-date draft is replaced. The Server Action is mocked; nothing here calls
// a network or a model.
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ generateInsight: vi.fn(), refresh: vi.fn() }));
vi.mock("./actions", () => ({ generateInsight: mocks.generateInsight }));
vi.mock("next/navigation", async () => {
  const actual = await vi.importActual<typeof import("next/navigation")>("next/navigation");
  return { ...actual, useRouter: () => ({ refresh: mocks.refresh }), unstable_rethrow: () => undefined };
});

import { GenerateInsightButton, IDLE_GENERATION, type GenerationUi } from "./generate-insight-button";
import { GENERATE_MESSAGES, generateFailure } from "./generation";
import { InsightWorkspace, useReportUnsavedEdits } from "./insight-workspace";

const EMPLOYEE_ID = "e0000000-0000-4000-8000-000000000001";
let renders = 0;
const generation = (overrides: Partial<GenerationUi> = {}): GenerationUi => ({
  ...IDLE_GENERATION,
  asOf: `render-${++renders}`,
  remainingToday: 26,
  dailyCap: 30,
  ...overrides,
});
function setup(props: Partial<React.ComponentProps<typeof GenerateInsightButton>> = {}, wrap: (children: ReactNode) => ReactNode = (c) => c) {
  const element = (next: Partial<React.ComponentProps<typeof GenerateInsightButton>> = {}) =>
    wrap(<GenerateInsightButton employeeId={EMPLOYEE_ID} reviewCount={12} hasInsight={false} generation={generation()} {...props} {...next} />);
  const view = render(<>{element()}</>);
  return { ...view, again: (next: Partial<React.ComponentProps<typeof GenerateInsightButton>>) => view.rerender(<>{element(next)}</>) };
}
const button = () => screen.getByRole("button", { name: /Generat/ });
const hint = () => screen.getByTestId("generate-hint");
const advance = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));

/** Stands in for the draft editor: reports unsaved edits to the workspace. */
function FakeEditor({ unsaved }: { unsaved: boolean }) {
  useReportUnsavedEdits(unsaved);
  return null;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"] });
  vi.setSystemTime(new Date("2026-12-18T12:00:00.000Z"));
  mocks.generateInsight.mockResolvedValue({ ok: true, kind: "created", message: GENERATE_MESSAGES.created });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("the cooldown", () => {
  it("is disabled with a live countdown that ticks down each second", async () => {
    setup({ hasInsight: true, generation: generation({ cooldownSeconds: 5 }) });
    await advance(0);
    expect(button()).toBeDisabled();
    expect(hint()).toHaveTextContent("Another insight can be generated in 5 seconds.");
    await advance(1000);
    expect(hint()).toHaveTextContent("in 4 seconds.");
    await advance(3000);
    expect(hint()).toHaveTextContent("in 1 second.");
  });
  it("enables the button, and clears the countdown text, when it reaches zero", async () => {
    setup({ hasInsight: true, generation: generation({ cooldownSeconds: 3 }) });
    await advance(0);
    expect(button()).toBeDisabled();
    await advance(3000);
    expect(button()).toBeEnabled();
    expect(hint()).not.toHaveTextContent(/can be generated in/);
  });
  it("does not click through while the countdown runs", async () => {
    setup({ hasInsight: true, generation: generation({ cooldownSeconds: 30 }) });
    await advance(0);
    fireEvent.click(button());
    expect(mocks.generateInsight).not.toHaveBeenCalled();
  });
  it("restarts from the database's figure when the page renders again", async () => {
    const view = setup({ hasInsight: true, generation: generation({ cooldownSeconds: 20 }) });
    await advance(0);
    await advance(10_000);
    expect(hint()).toHaveTextContent("in 10 seconds.");
    view.again({ generation: generation({ cooldownSeconds: 40 }) });
    await advance(0);
    expect(hint()).toHaveTextContent("in 40 seconds.");
  });
  it("starts counting after a refusal that says how long to wait, and the button comes back when it ends", async () => {
    mocks.generateInsight.mockResolvedValue(generateFailure("rate_limited", "cooldown", 7));
    setup({ hasInsight: true });
    await act(async () => void fireEvent.click(button()));
    expect(screen.getByRole("alert")).toHaveTextContent("Try again in 7 seconds.");
    expect(button()).toBeDisabled();
    expect(hint()).toHaveTextContent("in 7 seconds.");
    expect(mocks.refresh).toHaveBeenCalled();
    await advance(7000);
    expect(button()).toBeEnabled();
  });
  it("keeps the page's longer wait when a refusal names a shorter one", async () => {
    mocks.generateInsight.mockResolvedValue(generateFailure("rate_limited", "cooldown", 5));
    setup({ hasInsight: true, replacesDraft: false, generation: generation({ cooldownSeconds: 30 }) });
    await advance(0);
    expect(hint()).toHaveTextContent("in 30 seconds.");
  });
});

describe("the daily allowance", () => {
  it("is disabled once the day's allowance is used, and says so", () => {
    setup({ hasInsight: true, generation: generation({ capReached: true, remainingToday: 0 }) });
    expect(button()).toBeDisabled();
    expect(hint()).toHaveTextContent("You have used all 30 of today's generations.");
  });
  it("tells the manager how many are left in the confirmation", async () => {
    setup({ hasInsight: true, replacesDraft: true, generation: generation({ remainingToday: 1 }) });
    fireEvent.click(button());
    expect(screen.getByRole("alertdialog")).toHaveTextContent("This uses 1 of the 1 generation you have left today.");
  });
  it("shows the daily-cap refusal from the server", async () => {
    mocks.generateInsight.mockResolvedValue(generateFailure("rate_limited", "daily_cap"));
    setup({ hasInsight: true });
    await act(async () => void fireEvent.click(button()));
    expect(screen.getByRole("alert")).toHaveTextContent("today's limit");
  });
});

describe("a run that is already going", () => {
  it("shows 'Generating…', disables the button and makes no request, even if clicked", () => {
    setup({ generation: generation({ phase: "running", expiresInSeconds: 150 }) });
    expect(button()).toBeDisabled();
    expect(button()).toHaveTextContent("Generating…");
    expect(hint()).toHaveTextContent("A new insight is being generated for this employee.");
    fireEvent.click(button());
    expect(mocks.generateInsight).not.toHaveBeenCalled();
  });
  it("looks at the page again every few seconds while it runs", async () => {
    setup({ generation: generation({ phase: "running", expiresInSeconds: 150 }) });
    expect(mocks.refresh).not.toHaveBeenCalled();
    await advance(4000);
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    await advance(8000);
    expect(mocks.refresh).toHaveBeenCalledTimes(3);
  });
  it("looks once more just after it would be presumed dead, so a stuck run does not stay on screen", async () => {
    setup({ generation: generation({ phase: "running", expiresInSeconds: 2 }) });
    await advance(3000);
    expect(mocks.refresh).toHaveBeenCalled();
  });
  it("stops looking when the page says nothing is running any more", async () => {
    const view = setup({ generation: generation({ phase: "running", expiresInSeconds: 150 }) });
    view.again({ generation: generation({ phase: "idle" }) });
    mocks.refresh.mockClear();
    await advance(20_000);
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(button()).toBeEnabled();
  });
  it("an expired run does not disable the button or show 'Generating…'", () => {
    setup({ hasInsight: true, generation: generation({ phase: "expired" }) });
    expect(button()).toBeEnabled();
    expect(button()).not.toHaveTextContent("Generating…");
  });
  it("a refusal because a run is going makes the page look again", async () => {
    mocks.generateInsight.mockResolvedValue(generateFailure("generation_in_progress"));
    setup({ hasInsight: true });
    await act(async () => void fireEvent.click(button()));
    expect(screen.getByRole("alert")).toHaveTextContent(GENERATE_MESSAGES.generation_in_progress);
    expect(mocks.refresh).toHaveBeenCalled();
  });
  it("makes one request for a double click", async () => {
    setup({ hasInsight: true });
    await act(async () => {
      fireEvent.click(button());
      fireEvent.click(button());
    });
    expect(mocks.generateInsight).toHaveBeenCalledTimes(1);
  });
});

describe("an insight that already matches the reviews", () => {
  it("is not generated again: disabled with the reason, and no call is made", () => {
    setup({ hasInsight: true, upToDate: true });
    expect(button()).toBeDisabled();
    fireEvent.click(button());
    expect(mocks.generateInsight).not.toHaveBeenCalled();
  });
});

describe("replacing an out-of-date draft", () => {
  it("asks first, and makes no request until the manager confirms", () => {
    setup({ hasInsight: true, replacesDraft: true });
    fireEvent.click(button());
    const dialog = screen.getByRole("alertdialog");
    expect(within(dialog).getByText("Replace the current draft?")).toBeInTheDocument();
    expect(dialog).toHaveTextContent(/can not be approved.*replace it.*can not be brought back/);
    expect(mocks.generateInsight).not.toHaveBeenCalled();
  });
  it("puts focus on the safe choice, 'Keep editing'", () => {
    setup({ hasInsight: true, replacesDraft: true });
    fireEvent.click(button());
    expect(screen.getByRole("button", { name: "Keep editing" })).toHaveFocus();
  });
  it("cancelling, with the button or with Escape, keeps the draft and calls nothing", () => {
    setup({ hasInsight: true, replacesDraft: true });
    fireEvent.click(button());
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    fireEvent.click(button());
    fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Escape" });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(mocks.generateInsight).not.toHaveBeenCalled();
  });
  it("confirming makes exactly one request with only the employee id, and closes the dialog", async () => {
    setup({ hasInsight: true, replacesDraft: true });
    fireEvent.click(button());
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Replace draft" })));
    expect(mocks.generateInsight).toHaveBeenCalledTimes(1);
    expect(mocks.generateInsight).toHaveBeenCalledWith({ employeeId: EMPLOYEE_ID });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(GENERATE_MESSAGES.created);
  });
  it("a double click on 'Replace draft' still makes one request", async () => {
    setup({ hasInsight: true, replacesDraft: true });
    fireEvent.click(button());
    const replace = screen.getByRole("button", { name: "Replace draft" });
    await act(async () => {
      fireEvent.click(replace);
      fireEvent.click(replace);
    });
    expect(mocks.generateInsight).toHaveBeenCalledTimes(1);
  });
  it("asks nothing when there is no draft to replace", async () => {
    setup({ hasInsight: true, replacesDraft: false });
    await act(async () => void fireEvent.click(button()));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(mocks.generateInsight).toHaveBeenCalledTimes(1);
  });
  it("keeps the draft when the request is refused: the dialog is closed, the reason is shown, nothing is replaced", async () => {
    mocks.generateInsight.mockResolvedValue(generateFailure("rate_limited", "cooldown", 12));
    setup({ hasInsight: true, replacesDraft: true });
    fireEvent.click(button());
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Replace draft" })));
    expect(screen.getByRole("alert")).toHaveTextContent("Try again in 12 seconds.");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  describe("unsaved edits", () => {
    function withEditor(unsaved: boolean) {
      return function WithEditor(children: ReactNode) {
        return (
          <InsightWorkspace>
            <FakeEditor unsaved={unsaved} />
            {children}
          </InsightWorkspace>
        );
      };
    }
    it("are called out in the warning, so they are never lost silently", () => {
      setup({ hasInsight: true, replacesDraft: true }, withEditor(true));
      fireEvent.click(button());
      expect(screen.getByTestId("unsaved-warning")).toHaveTextContent("You have edits that are not saved. They will be lost.");
    });
    it("are not mentioned when there are none", () => {
      setup({ hasInsight: true, replacesDraft: true }, withEditor(false));
      fireEvent.click(button());
      expect(screen.queryByTestId("unsaved-warning")).not.toBeInTheDocument();
    });
    it("do not make the request on their own: the manager must still confirm", () => {
      setup({ hasInsight: true, replacesDraft: true }, withEditor(true));
      fireEvent.click(button());
      expect(mocks.generateInsight).not.toHaveBeenCalled();
      expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    });
    it("keeping them means cancelling, and nothing was changed", () => {
      setup({ hasInsight: true, replacesDraft: true }, withEditor(true));
      fireEvent.click(button());
      fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
      expect(mocks.generateInsight).not.toHaveBeenCalled();
    });
  });

  describe("what the employee sees meanwhile", () => {
    it("says an approved, current insight stays visible until the new one is approved", () => {
      setup({ hasInsight: true, replacesDraft: true, approved: { approvedOn: "December 3, 2026", stale: false } });
      fireEvent.click(button());
      expect(screen.getByRole("alertdialog")).toHaveTextContent("The approved insight from December 3, 2026 stays visible to the employee until you approve the new one.");
    });
    it("says an out-of-date approved insight is already hidden, so the employee sees nothing until the new one is approved", () => {
      setup({ hasInsight: true, replacesDraft: true, approved: { approvedOn: "December 3, 2026", stale: true } });
      fireEvent.click(button());
      expect(screen.getByRole("alertdialog")).toHaveTextContent("is out of date and is already hidden from the employee. They will see nothing until you approve the new one.");
    });
    it("says only that nothing is shown until approval when there is no approved insight", () => {
      setup({ hasInsight: true, replacesDraft: true, approved: null });
      fireEvent.click(button());
      expect(screen.getByRole("alertdialog")).not.toHaveTextContent(/approved insight/);
      expect(screen.getByRole("alertdialog")).toHaveTextContent("Nothing is shown to the employee until you approve the new draft.");
    });
  });
});
