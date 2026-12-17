import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => import("@/test/next-link-mock"));

import LoginPage, { metadata } from "./page";

describe("login page", () => {
  it("keeps the page title as Sign in", () => {
    expect(metadata.title).toBe("Sign in");
  });

  it("has exactly one h1, Welcome back, and one main landmark", () => {
    render(<LoginPage />);

    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1, name: "Welcome back" })).toBeInTheDocument();
    expect(screen.getAllByRole("main")).toHaveLength(1);
  });

  it("shows the synthetic-data banner above the main content", () => {
    render(<LoginPage />);

    const note = screen.getByRole("note");
    const main = screen.getByRole("main");
    expect(note).toBeInTheDocument();
    expect(
      note.compareDocumentPosition(main) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("renders the sign-in form with labelled fields and a Sign in button", () => {
    const { container } = render(<LoginPage />);

    expect(container.querySelectorAll("form")).toHaveLength(1);
    expect(screen.getByLabelText("Email")).toBeInTheDocument();
    expect(screen.getByLabelText("Password")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign in" })).toHaveAttribute("type", "submit");
    expect(screen.getByText(/does not sign anyone in/i)).toBeInTheDocument();
  });

  it("links to the manager and employee demo areas", () => {
    render(<LoginPage />);

    expect(screen.getByRole("link", { name: "Continue as Manager" })).toHaveAttribute(
      "href",
      "/manager",
    );
    expect(screen.getByRole("link", { name: "Continue as Employee" })).toHaveAttribute(
      "href",
      "/employee",
    );
  });

  it("keeps the demo links outside the form", () => {
    const { container } = render(<LoginPage />);
    const form = container.querySelector("form") as HTMLFormElement;

    expect(within(form).queryByRole("link")).not.toBeInTheDocument();
    expect(form.contains(screen.getByRole("link", { name: "Continue as Manager" }))).toBe(false);
    expect(form.contains(screen.getByRole("link", { name: "Continue as Employee" }))).toBe(false);
  });

  it("offers no remember-me, forgot-password or create-account features", () => {
    render(<LoginPage />);

    expect(screen.queryByText(/remember me/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/forgot/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/create account|sign up|register/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });
});
