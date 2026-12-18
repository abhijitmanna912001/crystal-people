import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => import("@/test/next-link-mock"));
// The real SignedInGate and DemoAccessSection are async Server Components. These
// stand-ins let the page's own structure be tested; the components themselves
// are tested in features/auth/server-components.test.tsx.
vi.mock("@/features/auth/signed-in-gate", () => ({
  SignedInGate: () => <p data-testid="signed-in-gate" />,
}));
vi.mock("@/features/auth/demo-access-section", async () => {
  const { DemoAccessButtons } = await import("@/features/auth/demo-access-buttons");
  return { DemoAccessSection: () => <DemoAccessButtons /> };
});
vi.mock("@/features/auth/actions", () => ({
  signIn: vi.fn(),
  signInAsDemoFromForm: vi.fn(),
  signOut: vi.fn(),
}));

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

    // The sign-in form and the demo form.
    const signIn = screen.getByRole("button", { name: "Sign in" });
    expect(container.querySelectorAll("form")).toHaveLength(2);
    expect(screen.getByLabelText("Email")).toBeInTheDocument();
    expect(screen.getByLabelText("Password")).toBeInTheDocument();
    expect(signIn).toHaveAttribute("type", "submit");
  });

  it("no longer claims that the form does nothing", () => {
    render(<LoginPage />);

    expect(screen.queryByText(/does not sign anyone in/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/isn't available yet/i)).not.toBeInTheDocument();
    expect(screen.getByText(/only holds synthetic data/i)).toBeInTheDocument();
  });

  it("offers the manager and employee demo buttons (not links to the protected areas)", () => {
    render(<LoginPage />);

    expect(screen.getByRole("button", { name: "Continue as Manager" })).toHaveAttribute("type", "submit");
    expect(screen.getByRole("button", { name: "Continue as Employee" })).toHaveAttribute("type", "submit");
    expect(screen.queryByRole("link", { name: /Continue as/ })).not.toBeInTheDocument();
  });

  it("keeps the demo buttons outside the sign-in form", () => {
    const { container } = render(<LoginPage />);
    const signInForm = container.querySelector("form") as HTMLFormElement;

    expect(signInForm).toContainElement(screen.getByLabelText("Email"));
    expect(signInForm.contains(screen.getByRole("button", { name: "Continue as Manager" }))).toBe(false);
    expect(signInForm.contains(screen.getByRole("button", { name: "Continue as Employee" }))).toBe(false);
    expect(within(signInForm).queryByRole("link")).not.toBeInTheDocument();
  });

  it("puts the signed-in check above the form, so a notice is seen first", () => {
    render(<LoginPage />);

    const gate = screen.getByTestId("signed-in-gate");
    const email = screen.getByLabelText("Email");
    expect(gate.compareDocumentPosition(email) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("offers no remember-me, forgot-password or create-account features", () => {
    render(<LoginPage />);

    expect(screen.queryByText(/remember me/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/forgot/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/create account|sign up|register/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });
});
