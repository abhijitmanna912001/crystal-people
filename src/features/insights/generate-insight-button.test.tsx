import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ generateInsight: vi.fn(), refresh: vi.fn() }));
vi.mock("./actions", () => ({ generateInsight: mocks.generateInsight }));
vi.mock("next/navigation", async () => {
  const actual = await vi.importActual<typeof import("next/navigation")>("next/navigation");
  return { ...actual, useRouter: () => ({ refresh: mocks.refresh }), unstable_rethrow: () => undefined };
});

import { GENERATE_MESSAGES, generateFailure } from "./generation";
import { GenerateInsightButton } from "./generate-insight-button";

const EMPLOYEE_ID = "e0000000-0000-4000-8000-000000000001";

function setup(props: Partial<React.ComponentProps<typeof GenerateInsightButton>> = {}) {
  return render(<GenerateInsightButton employeeId={EMPLOYEE_ID} reviewCount={5} hasInsight={false} {...props} />);
}

const button = () => screen.getByRole("button");

/** A promise the test resolves by hand, so the pending state can be observed. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("the minimum-review requirement", () => {
  it.each([0, 1])("is disabled, and says why, with %i saved reviews", (count) => {
    setup({ reviewCount: count });
    expect(button()).toBeDisabled();
    expect(screen.getByText(`Needs at least 2 saved reviews. This employee has ${count}.`)).toBeInTheDocument();
  });

  it("does nothing when a disabled button is clicked", () => {
    setup({ reviewCount: 1 });
    fireEvent.click(button());
    expect(mocks.generateInsight).not.toHaveBeenCalled();
  });

  it("describes the button with the requirement, so a screen reader hears it", () => {
    setup({ reviewCount: 1 });
    const hint = document.getElementById(button().getAttribute("aria-describedby")!);
    expect(hint).toHaveTextContent("Needs at least 2 saved reviews");
  });

  it("is enabled with exactly two reviews", () => {
    setup({ reviewCount: 2 });
    expect(button()).toBeEnabled();
  });

  it("tells the manager how many reviews will be used", () => {
    setup({ reviewCount: 30 });
    expect(screen.getByText("Uses up to the latest 12 of 30 saved reviews.")).toBeInTheDocument();
  });
});

describe("labels", () => {
  it("offers 'Generate insights' when there is no insight", () => {
    setup();
    expect(button()).toHaveTextContent("Generate insights");
  });

  it("offers 'Generate again' when an insight exists and the reviews changed since", () => {
    setup({ hasInsight: true });
    expect(button()).toHaveTextContent("Generate again");
    expect(button()).toBeEnabled();
    expect(screen.getByText(/A review changed since the last insight/)).toBeInTheDocument();
  });
  it("is disabled, and says why, when the existing insight already matches the current reviews", () => {
    setup({ hasInsight: true, upToDate: true });
    expect(button()).toBeDisabled();
    expect(screen.getByTestId("generate-hint")).toHaveTextContent(/reviews have not changed.*Nothing to generate/);
  });
});

describe("generating", () => {
  it("calls the action with the employee id and nothing else", async () => {
    mocks.generateInsight.mockResolvedValue({ ok: true, kind: "created", message: GENERATE_MESSAGES.created });
    setup();
    await act(async () => fireEvent.click(button()));
    expect(mocks.generateInsight).toHaveBeenCalledTimes(1);
    expect(mocks.generateInsight).toHaveBeenCalledWith({ employeeId: EMPLOYEE_ID });
  });

  it("shows a pending state while the request runs: disabled, busy, announced", async () => {
    const pending = deferred<unknown>();
    mocks.generateInsight.mockReturnValue(pending.promise);
    setup();
    await act(async () => fireEvent.click(button()));

    expect(button()).toBeDisabled();
    expect(button()).toHaveAttribute("aria-busy", "true");
    expect(button()).toHaveTextContent("Generating…");
    expect(screen.getByRole("status")).toHaveTextContent(/Generating the insight/);

    await act(async () => pending.resolve({ ok: true, kind: "created", message: GENERATE_MESSAGES.created }));
  });

  it("makes ONE request for a double click, and for clicks while it is pending", async () => {
    const pending = deferred<unknown>();
    mocks.generateInsight.mockReturnValue(pending.promise);
    setup();
    await act(async () => {
      fireEvent.click(button());
      fireEvent.click(button());
    });
    fireEvent.click(button());
    expect(mocks.generateInsight).toHaveBeenCalledTimes(1);
    await act(async () => pending.resolve({ ok: true, kind: "created", message: GENERATE_MESSAGES.created }));
  });

  it("shows the success message when a draft was created, and re-enables the button", async () => {
    mocks.generateInsight.mockResolvedValue({ ok: true, kind: "created", message: GENERATE_MESSAGES.created });
    setup();
    await act(async () => fireEvent.click(button()));
    expect(screen.getByRole("status")).toHaveTextContent(GENERATE_MESSAGES.created);
    expect(screen.getByRole("status")).toHaveTextContent(/not approved/);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(button()).toBeEnabled();
    expect(button()).not.toHaveAttribute("aria-busy");
  });

  it("shows a cached result as 'nothing new', not as a new draft", async () => {
    mocks.generateInsight.mockResolvedValue({ ok: true, kind: "cached", message: GENERATE_MESSAGES.cached });
    setup({ hasInsight: true });
    await act(async () => fireEvent.click(button()));
    expect(screen.getByRole("status")).toHaveTextContent(/No new insight was generated/);
    expect(screen.getByRole("status")).not.toHaveTextContent(/Draft created/);
  });

  it("clears the previous result when generating again", async () => {
    mocks.generateInsight.mockResolvedValueOnce(generateFailure("upstream_unavailable"));
    setup();
    await act(async () => fireEvent.click(button()));
    expect(screen.getByRole("alert")).toBeInTheDocument();

    const pending = deferred<unknown>();
    mocks.generateInsight.mockReturnValueOnce(pending.promise);
    await act(async () => fireEvent.click(button()));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await act(async () => pending.resolve({ ok: true, kind: "created", message: GENERATE_MESSAGES.created }));
  });
});

describe("errors", () => {
  it.each([
    ["insufficient_history", GENERATE_MESSAGES.insufficient_history],
    ["generation_in_progress", GENERATE_MESSAGES.generation_in_progress],
    ["source_changed", GENERATE_MESSAGES.source_changed],
    ["invalid_model_output", GENERATE_MESSAGES.invalid_model_output],
    ["upstream_unavailable", GENERATE_MESSAGES.upstream_unavailable],
    ["not_configured", GENERATE_MESSAGES.not_configured],
    ["forbidden", GENERATE_MESSAGES.forbidden],
    ["unauthenticated", GENERATE_MESSAGES.unauthenticated],
    ["internal_error", GENERATE_MESSAGES.internal_error],
    ["unavailable", GENERATE_MESSAGES.unavailable],
  ] as const)("shows %s as an alert with fixed text", async (error, message) => {
    mocks.generateInsight.mockResolvedValue(generateFailure(error));
    setup();
    await act(async () => fireEvent.click(button()));
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(button()).toBeEnabled();
  });

  it("shows the cooldown with the time to wait", async () => {
    mocks.generateInsight.mockResolvedValue(generateFailure("rate_limited", "cooldown", 37));
    setup();
    await act(async () => fireEvent.click(button()));
    expect(screen.getByRole("alert")).toHaveTextContent("An insight was generated for this employee a moment ago. Try again in 37 seconds.");
  });

  it("shows the daily cap", async () => {
    mocks.generateInsight.mockResolvedValue(generateFailure("rate_limited", "daily_cap"));
    setup();
    await act(async () => fireEvent.click(button()));
    expect(screen.getByRole("alert")).toHaveTextContent("You have reached today's limit for generating insights. Try again tomorrow.");
  });

  it("shows a safe message when the action itself throws, never the thrown text", async () => {
    mocks.generateInsight.mockRejectedValue(new Error("SECRET-DETAIL at /srv/app/actions.ts:41"));
    setup();
    await act(async () => fireEvent.click(button()));
    expect(screen.getByRole("alert")).toHaveTextContent(GENERATE_MESSAGES.unavailable);
    expect(document.body).not.toHaveTextContent("SECRET-DETAIL");
  });

  it("does not render a failed result as a success", async () => {
    mocks.generateInsight.mockResolvedValue(generateFailure("forbidden"));
    setup();
    await act(async () => fireEvent.click(button()));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});

describe("navigation", () => {
  it("shows no old result after the page is left and come back to (the body is rebuilt)", async () => {
    mocks.generateInsight.mockResolvedValue({ ok: true, kind: "created", message: GENERATE_MESSAGES.created });
    const { unmount } = setup();
    await act(async () => fireEvent.click(button()));
    expect(screen.getByRole("status")).toBeInTheDocument();
    unmount();

    setup();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(button()).toBeEnabled();
  });
});
