import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("./actions", () => ({ signOut: vi.fn(), signIn: vi.fn(), signInAsDemoFromForm: vi.fn() }));

import { NoAccessNotice } from "./signed-in-gate";

describe("NoAccessNotice", () => {
  it("says which account is signed in and that it has no access", () => {
    render(<NoAccessNotice email="orphan@example.com" />);

    const notice = screen.getByRole("status");
    expect(notice).toHaveTextContent("You are signed in as orphan@example.com");
    expect(notice).toHaveTextContent("not set up to use Crystal People");
  });

  it("still reads naturally without an email", () => {
    render(<NoAccessNotice email={null} />);

    expect(screen.getByRole("status")).toHaveTextContent(/^You are signed in, but this account is\s+not set up/);
  });

  it("offers a Sign out button in a form, so the user is never stuck", () => {
    const { container } = render(<NoAccessNotice email="orphan@example.com" />);

    const form = container.querySelector("form") as HTMLFormElement;
    expect(within(form).getByRole("button", { name: "Sign out" })).toHaveAttribute("type", "submit");
  });

  it("has no link to a protected area (which would only bounce back to /login)", () => {
    render(<NoAccessNotice email="orphan@example.com" />);

    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});
