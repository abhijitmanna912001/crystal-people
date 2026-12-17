import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DEMO_NOTICE, LoginForm } from "./login-form";

function setup() {
  const { container } = render(<LoginForm />);
  return {
    form: container.querySelector("form") as HTMLFormElement,
    email: screen.getByLabelText("Email") as HTMLInputElement,
    password: screen.getByLabelText("Password") as HTMLInputElement,
    submit: screen.getByRole("button", { name: "Sign in" }),
  };
}

function type(input: HTMLInputElement, value: string) {
  fireEvent.change(input, { target: { value } });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("LoginForm", () => {
  it("labels both fields and configures them for credentials", () => {
    const { email, password } = setup();

    expect(email).toHaveAttribute("type", "email");
    expect(email).toHaveAttribute("inputmode", "email");
    expect(email).toHaveAttribute("autocomplete", "username");
    expect(password).toHaveAttribute("type", "password");
    expect(password).toHaveAttribute("autocomplete", "current-password");
  });

  it("shows both required errors on an empty submit and focuses the email field", () => {
    const { email, password, submit } = setup();

    fireEvent.click(submit);

    expect(screen.getByText("Enter your email address.")).toBeInTheDocument();
    expect(screen.getByText("Enter your password.")).toBeInTheDocument();
    expect(email).toHaveAttribute("aria-invalid", "true");
    expect(password).toHaveAttribute("aria-invalid", "true");
    expect(email).toHaveAccessibleDescription("Enter your email address.");
    expect(password).toHaveAccessibleDescription("Enter your password.");
    expect(email).toHaveFocus();
  });

  it("focuses the password field when only the password is missing", () => {
    const { email, password, submit } = setup();
    type(email, "marcus.hale@example.com");

    fireEvent.click(submit);

    expect(password).toHaveFocus();
    expect(email).not.toHaveAttribute("aria-invalid");
  });

  it("explains an invalid email format", () => {
    const { email, password, submit } = setup();
    type(email, "not-an-email");
    type(password, "secret");

    fireEvent.click(submit);

    expect(screen.getByText("Enter a valid email address.")).toBeInTheDocument();
    expect(email).toHaveAttribute("aria-invalid", "true");
    expect(email).toHaveFocus();
  });

  it("clears an error as soon as the field is fixed", () => {
    const { email, submit } = setup();
    fireEvent.click(submit);
    expect(screen.getByText("Enter your email address.")).toBeInTheDocument();

    type(email, "a@b.co");

    expect(screen.queryByText("Enter your email address.")).not.toBeInTheDocument();
    expect(email).not.toHaveAttribute("aria-invalid");
    expect(email).not.toHaveAttribute("aria-describedby");
    // The other field's error is untouched.
    expect(screen.getByText("Enter your password.")).toBeInTheDocument();
  });

  it("toggles password visibility without losing the value", () => {
    const { password } = setup();
    type(password, "hunter2");

    const show = screen.getByRole("button", { name: "Show password" });
    expect(show).toHaveAttribute("type", "button");
    expect(show).toHaveAttribute("aria-controls", password.id);

    fireEvent.click(show);

    expect(password).toHaveAttribute("type", "text");
    expect(password).toHaveValue("hunter2");
    const hide = screen.getByRole("button", { name: "Hide password" });

    fireEvent.click(hide);

    expect(password).toHaveAttribute("type", "password");
    expect(password).toHaveValue("hunter2");
    expect(screen.getByRole("button", { name: "Show password" })).toBeInTheDocument();
  });

  it("does not submit the form when the toggle is clicked", () => {
    const { form } = setup();
    const onSubmit = vi.fn((event: Event) => event.preventDefault());
    form.addEventListener("submit", onSubmit);

    fireEvent.click(screen.getByRole("button", { name: "Show password" }));

    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.queryByText("Enter your email address.")).not.toBeInTheDocument();
  });

  it("shows the demo-only notice in a status region on a valid submit, without any request", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const { email, password, submit } = setup();
    const status = screen.getByRole("status");
    expect(status).toBeEmptyDOMElement();

    type(email, "marcus.hale@example.com");
    type(password, "secret");
    fireEvent.click(submit);

    expect(within(status).getByText(DEMO_NOTICE)).toBeInTheDocument();
    expect(screen.queryByText("Enter your email address.")).not.toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("does not log, store or leak credentials on submit", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const { email, password, submit } = setup();

    type(email, "marcus.hale@example.com");
    type(password, "secret");
    fireEvent.click(submit);

    expect(log).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();
    expect(document.cookie).toBe("");
  });

  it("shows no demo notice when validation fails", () => {
    const { submit } = setup();

    fireEvent.click(submit);

    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("hides the notice again if a later submit is invalid", () => {
    const { email, password, submit } = setup();
    type(email, "a@b.co");
    type(password, "x");
    fireEvent.click(submit);
    expect(screen.getByText(DEMO_NOTICE)).toBeInTheDocument();

    type(password, "");
    fireEvent.click(submit);

    expect(screen.queryByText(DEMO_NOTICE)).not.toBeInTheDocument();
    expect(screen.getByText("Enter your password.")).toBeInTheDocument();
  });

  it("has no input names and no form action, so nothing can be sent natively", () => {
    const { form, email, password } = setup();

    expect(email).not.toHaveAttribute("name");
    expect(password).not.toHaveAttribute("name");
    expect(form).not.toHaveAttribute("action");
    expect(form).not.toHaveAttribute("method");
    expect(form).toHaveAttribute("novalidate");
  });

  it("offers no extra account features", () => {
    setup();

    expect(screen.queryByText(/remember me/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/forgot/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/create account/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });
});
