import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { DemoChangesNotice } from "./demo-changes-notice";
import { Controls, makeReview, withSession } from "./review-session-test-utils";

function setup() {
  return render(
    withSession(
      <>
        <Controls
          actions={{
            "save one": (s) => s.saveReview(makeReview({ employeeId: "emp-013", month: "2026-12" }), "created"),
            "save two": (s) => s.saveReview(makeReview({ employeeId: "emp-014", month: "2026-12" }), "created"),
          }}
        />
        <main id="main-content" tabIndex={-1}>
          <DemoChangesNotice />
        </main>
      </>,
    ),
  );
}

describe("DemoChangesNotice", () => {
  it("renders nothing while there are no demo changes", () => {
    setup();

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reset demo changes" })).not.toBeInTheDocument();
  });

  it("says the changes are temporary and in-memory only", () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "save one" }));

    const notice = screen.getByRole("status");
    expect(notice).toHaveTextContent("1 demo change in this session.");
    expect(notice).toHaveTextContent("in-memory state");
    expect(notice).toHaveTextContent("not stored in a database or in your browser");
    expect(notice).toHaveTextContent("lost when you reload the page or leave the manager area");
  });

  it("counts changes and pluralises", () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "save one" }));
    fireEvent.click(screen.getByRole("button", { name: "save two" }));

    expect(screen.getByRole("status")).toHaveTextContent("2 demo changes in this session.");
  });

  it("resets the changes, hides itself and moves focus to the main content", () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "save one" }));

    fireEvent.click(screen.getByRole("button", { name: "Reset demo changes" }));

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByRole("main")).toHaveFocus();
  });
});
