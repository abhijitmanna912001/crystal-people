import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ signOut: vi.fn(), signInAsDemo: vi.fn() }));
vi.mock("@/features/auth/actions", () => ({ signOut: mocks.signOut, signInAsDemo: mocks.signInAsDemo }));

import {
  DEMO_UNAVAILABLE_MESSAGE,
  SERVICE_UNAVAILABLE_MESSAGE,
} from "@/features/auth/auth-messages";

import { RedirectCatcher, makeRedirectError } from "@/test/redirect-harness";

import { UserMenu, type UserMenuIdentity } from "./user-menu";

const MANAGER: UserMenuIdentity = {
  name: "Marcus Hale",
  email: "marcus.hale@example.com",
  jobTitle: "Head of Operations",
};
const EMPLOYEE: UserMenuIdentity = {
  name: "Amara Okafor",
  email: "amara.okafor@example.com",
  jobTitle: "Senior Engineer",
};

// jsdom has no ResizeObserver, which Radix popper positioning needs.
beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

// See login-form.test.tsx: a request left hanging would block later tests.
const hanging: (() => void)[] = [];
function pending(mock: typeof mocks.signOut) {
  let finish!: (value: unknown) => void;
  mock.mockReturnValue(new Promise((resolve) => (finish = resolve)));
  hanging.push(() => finish({ ok: false, message: "done" }));
}

beforeEach(() => {
  mocks.signOut.mockReset();
  mocks.signInAsDemo.mockReset();
  mocks.signOut.mockResolvedValue(undefined);
  mocks.signInAsDemo.mockResolvedValue({ ok: false, message: DEMO_UNAVAILABLE_MESSAGE });
});

afterEach(async () => {
  await act(async () => {
    for (const finish of hanging.splice(0)) finish();
  });
});

function openMenu(name: string) {
  const trigger = screen.getByRole("button", { name });
  trigger.focus();
  fireEvent.keyDown(trigger, { key: "Enter" });
}

describe("UserMenu identity", () => {
  it("is closed until opened", () => {
    render(<UserMenu identity={MANAGER} />);

    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("names the real signed-in person on the trigger, with no 'demo' wording", () => {
    render(<UserMenu identity={MANAGER} currentRole="manager" />);

    expect(screen.getByRole("button", { name: "User menu: Marcus Hale" })).toBeInTheDocument();
    expect(screen.queryByText(/demo user/i)).not.toBeInTheDocument();
  });

  it("opens from the keyboard and shows name, job title and email", () => {
    render(<UserMenu identity={MANAGER} currentRole="manager" />);

    openMenu("User menu: Marcus Hale");

    const menu = screen.getByRole("menu");
    expect(within(menu).getByText("Marcus Hale")).toBeInTheDocument();
    expect(within(menu).getByText("Head of Operations")).toBeInTheDocument();
    expect(within(menu).getByText("marcus.hale@example.com")).toBeInTheDocument();
  });

  it.each([
    [MANAGER, "manager", "Manager"],
    [EMPLOYEE, "employee", "Employee"],
  ] as const)("labels the %s role from the database role it is given", (identity, role, label) => {
    render(<UserMenu identity={identity} currentRole={role} />);
    openMenu(`User menu: ${identity.name}`);

    expect(within(screen.getByRole("menu")).getByText(label)).toBeInTheDocument();
  });

  it("shows no role label when none is given", () => {
    render(<UserMenu identity={MANAGER} />);
    openMenu("User menu: Marcus Hale");

    const menu = screen.getByRole("menu");
    expect(within(menu).queryByText("Manager")).not.toBeInTheDocument();
    expect(within(menu).queryByText("Employee")).not.toBeInTheDocument();
  });

  it("has no links: moving between areas is not the menu's job", () => {
    render(<UserMenu identity={MANAGER} currentRole="manager" demoSwitch />);
    openMenu("User menu: Marcus Hale");

    expect(within(screen.getByRole("menu")).queryByRole("link")).not.toBeInTheDocument();
  });
});

describe("UserMenu when an action succeeds (it redirects)", () => {
  // Next.js REJECTS the action's promise with a redirect error and lets its
  // RedirectBoundary navigate. The menu must let that through, not report a
  // failure and reopen itself (a reopened modal menu would lock the new page).
  function renderWithBoundary(props: Parameters<typeof UserMenu>[0]) {
    const caught = vi.fn();
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <RedirectCatcher onCaught={caught}>
        <UserMenu {...props} />
      </RedirectCatcher>,
    );
    return caught;
  }

  it("sign out: hands the redirect to the framework and does not reopen the menu", async () => {
    const redirectError = makeRedirectError("/login");
    mocks.signOut.mockRejectedValue(redirectError);
    const caught = renderWithBoundary({ identity: MANAGER, currentRole: "manager" });
    openMenu("User menu: Marcus Hale");

    fireEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));

    await waitFor(() => expect(caught).toHaveBeenCalledWith(redirectError));
    expect(screen.queryByText("Could not sign out. Try again.")).not.toBeInTheDocument();
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("demo switch: hands the redirect to the framework and does not reopen the menu", async () => {
    const redirectError = makeRedirectError("/employee");
    mocks.signInAsDemo.mockRejectedValue(redirectError);
    const caught = renderWithBoundary({ identity: MANAGER, currentRole: "manager", demoSwitch: true });
    openMenu("User menu: Marcus Hale");

    fireEvent.click(screen.getByRole("menuitem", { name: "Employee demo account" }));

    await waitFor(() => expect(caught).toHaveBeenCalledWith(redirectError));
    expect(screen.queryByText(SERVICE_UNAVAILABLE_MESSAGE)).not.toBeInTheDocument();
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(document.body.style.pointerEvents).not.toBe("none");
  });
});

describe("UserMenu sign out", () => {
  it("is a menu item that calls the sign-out action", async () => {
    render(<UserMenu identity={MANAGER} currentRole="manager" />);
    openMenu("User menu: Marcus Hale");

    fireEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));

    await waitFor(() => expect(mocks.signOut).toHaveBeenCalledTimes(1));
  });

  it("closes the menu at once, so a modal can not outlive the page it belongs to", async () => {
    pending(mocks.signOut);
    render(<UserMenu identity={MANAGER} currentRole="manager" />);
    openMenu("User menu: Marcus Hale");

    fireEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));

    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    // Radix locks the page behind an open modal menu; nothing may be left locked.
    expect(document.body.style.pointerEvents).not.toBe("none");
    expect(document.querySelectorAll("[data-aria-hidden]")).toHaveLength(0);
  });

  it("shows progress on the trigger and announces it outside the menu", async () => {
    pending(mocks.signOut);
    render(<UserMenu identity={MANAGER} currentRole="manager" />);
    openMenu("User menu: Marcus Hale");

    fireEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));

    const trigger = await screen.findByRole("button", { name: "User menu: Marcus Hale" });
    await waitFor(() => expect(trigger).toHaveAttribute("aria-busy", "true"));
    expect(trigger.querySelector("svg.animate-spin")).not.toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Signing out…");
  });

  it("does not start a second sign-out while one is running", async () => {
    pending(mocks.signOut);
    render(<UserMenu identity={MANAGER} currentRole="manager" />);
    openMenu("User menu: Marcus Hale");
    fireEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());

    openMenu("User menu: Marcus Hale");
    fireEvent.click(await screen.findByRole("menuitem", { name: "Sign out" }));

    expect(mocks.signOut).toHaveBeenCalledTimes(1);
  });

  it("reopens the menu with the reason when signing out fails", async () => {
    mocks.signOut.mockRejectedValue(new Error("network down"));
    render(<UserMenu identity={MANAGER} currentRole="manager" />);
    openMenu("User menu: Marcus Hale");

    fireEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));

    const menu = await screen.findByRole("menu");
    expect(await within(menu).findByText("Could not sign out. Try again.")).toBeInTheDocument();
    // The reopened modal menu hides the trigger from assistive technology, so it is found by its label.
    expect(screen.getByLabelText("User menu: Marcus Hale")).not.toHaveAttribute("aria-busy");
  });
});

describe("UserMenu demo account switch", () => {
  it("is hidden unless the server enabled demo login", () => {
    render(<UserMenu identity={MANAGER} currentRole="manager" />);
    openMenu("User menu: Marcus Hale");

    expect(screen.queryByText("Switch demo account")).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /demo account/i })).not.toBeInTheDocument();
  });

  it("is hidden when the current role is unknown", () => {
    render(<UserMenu identity={MANAGER} demoSwitch />);
    openMenu("User menu: Marcus Hale");

    expect(screen.queryByText("Switch demo account")).not.toBeInTheDocument();
  });

  it("offers only the OTHER account, and says the data is synthetic", () => {
    render(<UserMenu identity={MANAGER} currentRole="manager" demoSwitch />);
    openMenu("User menu: Marcus Hale");

    expect(screen.getByText("Switch demo account")).toHaveClass("uppercase");
    expect(screen.getByRole("menuitem", { name: "Employee demo account" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Manager demo account" })).not.toBeInTheDocument();
    expect(screen.getByText("Demo accounts hold synthetic data only.")).toBeInTheDocument();
  });

  it("offers the manager account to an employee", () => {
    render(<UserMenu identity={EMPLOYEE} currentRole="employee" demoSwitch />);
    openMenu("User menu: Amara Okafor");

    expect(screen.getByRole("menuitem", { name: "Manager demo account" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Employee demo account" })).not.toBeInTheDocument();
  });

  it.each([
    [MANAGER, "manager", "Employee demo account", "employee"],
    [EMPLOYEE, "employee", "Manager demo account", "manager"],
  ] as const)("calls the demo action for the other role (%s -> %s)", async (identity, role, label, target) => {
    render(<UserMenu identity={identity} currentRole={role} demoSwitch />);
    openMenu(`User menu: ${identity.name}`);

    fireEvent.click(screen.getByRole("menuitem", { name: label }));

    await waitFor(() => expect(mocks.signInAsDemo).toHaveBeenCalledWith(target));
    expect(mocks.signInAsDemo).toHaveBeenCalledTimes(1);
  });

  it("closes the menu and shows progress on the trigger while switching", async () => {
    pending(mocks.signInAsDemo);
    render(<UserMenu identity={MANAGER} currentRole="manager" demoSwitch />);
    openMenu("User menu: Marcus Hale");

    fireEvent.click(screen.getByRole("menuitem", { name: "Employee demo account" }));

    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "User menu: Marcus Hale" })).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("status")).toHaveTextContent("Switching account…");
    expect(document.body.style.pointerEvents).not.toBe("none");
  });

  it("reopens the menu with the action's failure message", async () => {
    render(<UserMenu identity={MANAGER} currentRole="manager" demoSwitch />);
    openMenu("User menu: Marcus Hale");

    fireEvent.click(screen.getByRole("menuitem", { name: "Employee demo account" }));

    const menu = await screen.findByRole("menu");
    expect(await within(menu).findByText(DEMO_UNAVAILABLE_MESSAGE)).toBeInTheDocument();
  });

  it("shows a service message when the request fails", async () => {
    mocks.signInAsDemo.mockRejectedValue(new Error("network down"));
    render(<UserMenu identity={MANAGER} currentRole="manager" demoSwitch />);
    openMenu("User menu: Marcus Hale");

    fireEvent.click(screen.getByRole("menuitem", { name: "Employee demo account" }));

    expect(await screen.findByText(SERVICE_UNAVAILABLE_MESSAGE)).toBeInTheDocument();
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });
});

describe("UserMenu design", () => {
  it("shows an avatar with initials, the name, job title and a muted email", () => {
    render(<UserMenu identity={MANAGER} currentRole="manager" />);
    openMenu("User menu: Marcus Hale");

    const menu = screen.getByRole("menu");
    const avatar = within(menu).getByText("MH");
    expect(avatar).toHaveAttribute("aria-hidden", "true");
    expect(avatar.className).toContain("rounded-full");
    expect(within(menu).getByText("Marcus Hale")).toHaveClass("font-semibold", "text-base");
    expect(within(menu).getByText("Head of Operations")).toHaveClass(
      "text-muted-foreground",
      "text-[0.8125rem]",
    );
    expect(within(menu).getByText("marcus.hale@example.com")).toHaveClass("text-[0.8125rem]");
  });

  it("gives the menu rows a 44px minimum height and a 15px label", () => {
    render(<UserMenu identity={MANAGER} currentRole="manager" demoSwitch />);
    openMenu("User menu: Marcus Hale");

    for (const name of ["Employee demo account", "Sign out"]) {
      expect(screen.getByRole("menuitem", { name }), name).toHaveClass("min-h-11", "text-[0.9375rem]");
    }
  });

  it("gives each option a decorative icon", () => {
    render(<UserMenu identity={MANAGER} currentRole="manager" demoSwitch />);
    openMenu("User menu: Marcus Hale");

    for (const name of ["Employee demo account", "Sign out"]) {
      const icon = screen.getByRole("menuitem", { name }).querySelector("svg");
      expect(icon, name).not.toBeNull();
      expect(icon).toHaveAttribute("aria-hidden", "true");
    }
  });

  it("keeps Sign out neutral until hovered or focused, then a restrained destructive tint", () => {
    render(<UserMenu identity={MANAGER} currentRole="manager" />);
    openMenu("User menu: Marcus Hale");

    const signOut = screen.getByRole("menuitem", { name: "Sign out" });
    expect(signOut.className).not.toMatch(/(^|\s)text-destructive/);
    expect(signOut.className).toContain("focus:bg-destructive/10");
    expect(signOut.className).toContain("focus:text-destructive!");
  });

  it("uses a compact width", () => {
    render(<UserMenu identity={MANAGER} currentRole="manager" />);
    openMenu("User menu: Marcus Hale");

    expect(screen.getByRole("menu")).toHaveClass("w-[17.5rem]", "p-2");
  });

  it("has always-present status regions: one in the menu for failures, one outside for progress", () => {
    render(<UserMenu identity={MANAGER} currentRole="manager" />);
    openMenu("User menu: Marcus Hale");

    const regions = screen.getAllByRole("status");
    expect(regions).toHaveLength(2);
    for (const region of regions) expect(region).toHaveAttribute("aria-live", "polite");
    expect(within(screen.getByRole("menu")).getAllByRole("status")).toHaveLength(1);
  });
});

describe("UserMenu item styling", () => {
  it("gives every menu item a pointer cursor", () => {
    render(<UserMenu identity={MANAGER} currentRole="manager" demoSwitch />);
    openMenu("User menu: Marcus Hale");

    for (const name of ["Employee demo account", "Sign out"]) {
      const item = screen.getByRole("menuitem", { name });
      expect(item.className, name).toContain("cursor-pointer");
      expect(item.className, name).not.toContain("cursor-default");
    }
  });

  it("shows the strong focus ring only in keyboard mode", () => {
    render(<UserMenu identity={MANAGER} currentRole="manager" demoSwitch />);
    openMenu("User menu: Marcus Hale");

    const menu = screen.getByRole("menu");
    expect(menu).toHaveAttribute("data-input", "keyboard");
    const item = screen.getByRole("menuitem", { name: "Employee demo account" });
    // The ring utilities are gated on the menu's input mode, never plain `focus:`.
    expect(item.className).toContain("group-data-[input=keyboard]/menu:focus:shadow-");
    expect(item.className).not.toMatch(/(^|\s)focus:(ring|shadow)/);

    fireEvent.pointerMove(menu);
    expect(menu).toHaveAttribute("data-input", "pointer");

    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(menu).toHaveAttribute("data-input", "keyboard");
  });

  it("opens in pointer mode when the trigger is clicked with the mouse", () => {
    render(<UserMenu identity={MANAGER} />);
    const trigger = screen.getByRole("button", { name: "User menu: Marcus Hale" });

    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: "mouse" });

    expect(screen.getByRole("menu")).toHaveAttribute("data-input", "pointer");
  });
});
