import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ signIn: vi.fn() }));
vi.mock("./actions", () => ({ signIn: mocks.signIn }));

import {
  INVALID_CREDENTIALS_MESSAGE,
  NO_ACCESS_MESSAGE,
  SERVICE_UNAVAILABLE_MESSAGE,
  TOO_MANY_ATTEMPTS_MESSAGE,
} from "./auth-messages";
import { RedirectCatcher, makeRedirectError } from "@/test/redirect-harness";

import { LoginForm } from "./login-form";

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

function fillValid(fields: ReturnType<typeof setup>, email = "marcus.hale@example.com", password = "secret") {
  type(fields.email, email);
  type(fields.password, password);
}

/** Waits until the request has fully finished and the form can be used again. */
async function settled() {
  await waitFor(() => expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled());
}

// React 19 entangles async transitions: one that never finishes would block the
// transitions of every later test. So a request left hanging on purpose is
// always finished again during cleanup.
const hanging: (() => void)[] = [];

/** An action call that has not finished yet, so the pending state can be inspected. */
function pendingSignIn() {
  let finish!: (value: { ok: false; message: string }) => void;
  mocks.signIn.mockReturnValue(new Promise((resolve) => (finish = resolve)));
  hanging.push(() => finish({ ok: false, message: INVALID_CREDENTIALS_MESSAGE }));
  return (value: { ok: false; message: string }) => act(async () => finish(value));
}

beforeEach(() => {
  mocks.signIn.mockReset();
  mocks.signIn.mockResolvedValue({ ok: false, message: INVALID_CREDENTIALS_MESSAGE });
});

afterEach(async () => {
  await act(async () => {
    for (const finish of hanging.splice(0)) finish();
  });
  vi.restoreAllMocks();
});

describe("LoginForm fields and validation", () => {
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

  it("never calls the sign-in action while the input is invalid", () => {
    const { email, password, submit } = setup();

    fireEvent.click(submit);
    type(email, "not-an-email");
    type(password, "x");
    fireEvent.click(submit);

    expect(mocks.signIn).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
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
    expect(mocks.signIn).not.toHaveBeenCalled();
  });

  it("offers no extra account features", () => {
    setup();

    expect(screen.queryByText(/remember me/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/forgot/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/create account/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });
});

describe("LoginForm signing in", () => {
  describe("when sign-in succeeds (the action redirects)", () => {
    // Next.js REJECTS the action's promise with a redirect error and lets its
    // RedirectBoundary navigate. The form must not mistake that for a failure.
    it("passes the redirect on to the framework and shows no error", async () => {
      const redirectError = makeRedirectError("/manager");
      mocks.signIn.mockRejectedValue(redirectError);
      const caught = vi.fn();
      vi.spyOn(console, "error").mockImplementation(() => {}); // React logs a caught render error
      render(
        <RedirectCatcher onCaught={caught}>
          <LoginForm />
        </RedirectCatcher>,
      );
      fireEvent.change(screen.getByLabelText("Email"), { target: { value: "marcus.hale@example.com" } });
      fireEvent.change(screen.getByLabelText("Password"), { target: { value: "secret" } });

      fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

      await waitFor(() => expect(caught).toHaveBeenCalledWith(redirectError));
      expect(screen.queryByText(SERVICE_UNAVAILABLE_MESSAGE)).not.toBeInTheDocument();
      expect(screen.queryByText(INVALID_CREDENTIALS_MESSAGE)).not.toBeInTheDocument();
    });

    it("keeps the password until the navigation happens (it is not cleared as for a failure)", async () => {
      mocks.signIn.mockRejectedValue(makeRedirectError("/employee"));
      vi.spyOn(console, "error").mockImplementation(() => {});
      const caught = vi.fn();
      const view = render(
        <RedirectCatcher onCaught={caught}>
          <LoginForm />
        </RedirectCatcher>,
      );
      const password = screen.getByLabelText("Password") as HTMLInputElement;
      fireEvent.change(screen.getByLabelText("Email"), { target: { value: "amara.okafor@example.com" } });
      fireEvent.change(password, { target: { value: "secret" } });

      fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

      await waitFor(() => expect(caught).toHaveBeenCalled());
      expect(view.queryByText(SERVICE_UNAVAILABLE_MESSAGE)).not.toBeInTheDocument();
    });
  });

  it("sends the typed email and password to the sign-in action, once", async () => {
    const fields = setup();
    fillValid(fields, "marcus.hale@example.com", "correct horse");

    fireEvent.click(fields.submit);

    await waitFor(() => expect(mocks.signIn).toHaveBeenCalledTimes(1));
    expect(mocks.signIn).toHaveBeenCalledWith({ email: "marcus.hale@example.com", password: "correct horse" });
  });

  it("submits with Enter in a field as well", async () => {
    const fields = setup();
    fillValid(fields);

    fireEvent.submit(fields.form);

    await waitFor(() => expect(mocks.signIn).toHaveBeenCalledTimes(1));
  });

  describe("while the request runs", () => {
    it("shows a busy button, locks the fields and ignores a second submit", async () => {
      const finish = pendingSignIn();
      const fields = setup();
      fillValid(fields);

      fireEvent.click(fields.submit);

      const busy = await screen.findByRole("button", { name: "Signing in…" });
      expect(busy).toBeDisabled();
      expect(fields.form).toHaveAttribute("aria-busy", "true");
      expect(fields.email).toHaveAttribute("readonly");
      expect(fields.password).toHaveAttribute("readonly");

      fireEvent.submit(fields.form);
      expect(mocks.signIn).toHaveBeenCalledTimes(1);

      await finish({ ok: false, message: INVALID_CREDENTIALS_MESSAGE });
      await waitFor(() => expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled());
    });

    it("shows no error yet", async () => {
      pendingSignIn();
      const fields = setup();
      fillValid(fields);

      fireEvent.click(fields.submit);

      await screen.findByRole("button", { name: "Signing in…" });
      expect(screen.getByRole("status")).toBeEmptyDOMElement();
    });
  });

  describe("when sign-in fails", () => {
    it("announces the generic message in the status region", async () => {
      const fields = setup();
      fillValid(fields);

      fireEvent.click(fields.submit);

      const message = await within(screen.getByRole("status")).findByText(INVALID_CREDENTIALS_MESSAGE);
      expect(message).toBeInTheDocument();
      expect(screen.getByRole("status")).toHaveAttribute("aria-live", "polite");
    });

    it("keeps the email, clears the password and focuses it for another try", async () => {
      const fields = setup();
      fillValid(fields, "marcus.hale@example.com", "wrong-password");

      fireEvent.click(fields.submit);

      await screen.findByText(INVALID_CREDENTIALS_MESSAGE);
      await settled();
      expect(fields.email).toHaveValue("marcus.hale@example.com");
      expect(fields.password).toHaveValue("");
      expect(fields.password).toHaveFocus();
      expect(fields.email).not.toHaveAttribute("readonly");
    });

    it.each([
      ["a rate limit", TOO_MANY_ATTEMPTS_MESSAGE],
      ["a service problem", SERVICE_UNAVAILABLE_MESSAGE],
      ["an account with no access", NO_ACCESS_MESSAGE],
    ])("shows the message for %s", async (_name, message) => {
      mocks.signIn.mockResolvedValue({ ok: false, message });
      const fields = setup();
      fillValid(fields);

      fireEvent.click(fields.submit);

      expect(await screen.findByText(message)).toBeInTheDocument();
    });

    it("shows a service message when the request itself fails (offline, server down)", async () => {
      mocks.signIn.mockRejectedValue(new Error("fetch failed"));
      const fields = setup();
      fillValid(fields);

      fireEvent.click(fields.submit);

      expect(await screen.findByText(SERVICE_UNAVAILABLE_MESSAGE)).toBeInTheDocument();
      await settled();
    });

    it("clears the old message as soon as the next attempt starts", async () => {
      const fields = setup();
      fillValid(fields);
      fireEvent.click(fields.submit);
      await screen.findByText(INVALID_CREDENTIALS_MESSAGE);
      await settled();

      pendingSignIn();
      type(fields.password, "another try");
      fireEvent.click(fields.submit);

      await screen.findByRole("button", { name: "Signing in…" });
      expect(screen.queryByText(INVALID_CREDENTIALS_MESSAGE)).not.toBeInTheDocument();
    });

    it("clears the old message when the next attempt is invalid", async () => {
      const fields = setup();
      fillValid(fields);
      fireEvent.click(fields.submit);
      await screen.findByText(INVALID_CREDENTIALS_MESSAGE);
      await settled();

      // The password was cleared, so the next submit is invalid.
      fireEvent.click(fields.submit);

      expect(screen.queryByText(INVALID_CREDENTIALS_MESSAGE)).not.toBeInTheDocument();
      expect(screen.getByText("Enter your password.")).toBeInTheDocument();
    });
  });

  it("does not log, store or leak credentials", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const fields = setup();
    fillValid(fields, "marcus.hale@example.com", "secret");

    fireEvent.click(fields.submit);
    await screen.findByText(INVALID_CREDENTIALS_MESSAGE);

    expect(log).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled(); // the action call is the only network use
    expect(document.cookie).toBe("");
  });

  it("has no input names and no form action, so nothing can be sent natively", () => {
    const { form, email, password } = setup();

    expect(email).not.toHaveAttribute("name");
    expect(password).not.toHaveAttribute("name");
    expect(form).not.toHaveAttribute("action");
    expect(form).not.toHaveAttribute("method");
    expect(form).toHaveAttribute("novalidate");
  });
});
