import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ signInAsDemoFromForm: vi.fn() }));
vi.mock("./actions", () => ({ signInAsDemoFromForm: mocks.signInAsDemoFromForm }));

import { DEMO_UNAVAILABLE_MESSAGE } from "./auth-messages";
import { DemoAccessButtons } from "./demo-access-buttons";

// See login-form.test.tsx: a request left hanging would block later tests.
const hanging: (() => void)[] = [];

function pendingAction() {
  let finish!: (value: null) => void;
  mocks.signInAsDemoFromForm.mockReturnValue(new Promise((resolve) => (finish = resolve)));
  hanging.push(() => finish(null));
  return () => act(async () => finish(null));
}

beforeEach(() => {
  mocks.signInAsDemoFromForm.mockReset();
  mocks.signInAsDemoFromForm.mockResolvedValue(null);
});

afterEach(async () => {
  await act(async () => {
    for (const finish of hanging.splice(0)) finish();
  });
});

const manager = () => screen.getByRole("button", { name: "Continue as Manager" });
const employee = () => screen.getByRole("button", { name: "Continue as Employee" });

describe("DemoAccessButtons", () => {
  it("shows a labelled section with a Manager and an Employee button, in that order", () => {
    render(<DemoAccessButtons />);

    const section = screen.getByRole("region", { name: "Or explore the demo" });
    const buttons = within(section).getAllByRole("button");
    expect(buttons.map((b) => b.textContent)).toEqual(["Continue as Manager", "Continue as Employee"]);
    for (const button of buttons) {
      expect(button).toHaveAttribute("type", "submit");
      expect(button.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    }
  });

  it("is one plain form, and each button names its role", () => {
    const { container } = render(<DemoAccessButtons />);

    expect(container.querySelectorAll("form")).toHaveLength(1);
    expect(manager()).toHaveAttribute("name", "role");
    expect(manager()).toHaveAttribute("value", "manager");
    expect(employee()).toHaveAttribute("name", "role");
    expect(employee()).toHaveAttribute("value", "employee");
  });

  it("contains no password, no email field and no hidden credentials", () => {
    const { container } = render(<DemoAccessButtons />);

    expect(container.querySelector("input")).toBeNull();
    expect(container.innerHTML).not.toMatch(/password|@example\.com/i);
  });

  it("submits the pressed button's role to the server action", async () => {
    render(<DemoAccessButtons />);

    fireEvent.click(manager());

    await waitFor(() => expect(mocks.signInAsDemoFromForm).toHaveBeenCalledTimes(1));
    const formData = mocks.signInAsDemoFromForm.mock.calls[0][1] as FormData;
    expect(formData.get("role")).toBe("manager");
  });

  it("submits the employee role for the Employee button", async () => {
    render(<DemoAccessButtons />);

    fireEvent.click(employee());

    await waitFor(() => expect(mocks.signInAsDemoFromForm).toHaveBeenCalledTimes(1));
    expect((mocks.signInAsDemoFromForm.mock.calls[0][1] as FormData).get("role")).toBe("employee");
  });

  it("disables both buttons while signing in, and relabels only the pressed one", async () => {
    const finish = pendingAction();
    render(<DemoAccessButtons />);

    fireEvent.click(employee());

    await screen.findByRole("button", { name: "Signing in…" });
    expect(screen.getByRole("button", { name: "Signing in…" })).toBeDisabled();
    expect(manager()).toBeDisabled();
    expect(manager()).toHaveTextContent("Continue as Manager");

    await finish();
    await waitFor(() => expect(manager()).toBeEnabled());
    expect(employee()).toBeEnabled();
  });

  it("announces a failure in a status region", async () => {
    mocks.signInAsDemoFromForm.mockResolvedValue({ ok: false, message: DEMO_UNAVAILABLE_MESSAGE });
    render(<DemoAccessButtons />);
    const status = screen.getByRole("status");
    expect(status).toBeEmptyDOMElement();

    fireEvent.click(manager());

    expect(await within(status).findByText(DEMO_UNAVAILABLE_MESSAGE)).toBeInTheDocument();
    expect(status).toHaveAttribute("aria-live", "polite");
  });
});
