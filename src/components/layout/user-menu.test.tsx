import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => import("@/test/next-link-mock"));

import { DEMO_IDENTITIES } from "./demo-identities";
import { UserMenu } from "./user-menu";

// jsdom has no ResizeObserver, which Radix popper positioning needs.
beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

function openMenu(name: string) {
  const trigger = screen.getByRole("button", { name });
  trigger.focus();
  fireEvent.keyDown(trigger, { key: "Enter" });
}

describe("UserMenu", () => {
  it("is closed until opened", () => {
    render(<UserMenu identity={DEMO_IDENTITIES.manager} />);

    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("opens from the keyboard and labels the identity as a demo user", () => {
    render(<UserMenu identity={DEMO_IDENTITIES.manager} />);

    openMenu("Demo user menu: Marcus Hale");

    const menu = screen.getByRole("menu");
    expect(within(menu).getByText("Demo user")).toBeInTheDocument();
    expect(within(menu).getByText("Marcus Hale")).toBeInTheDocument();
    expect(within(menu).getByText("marcus.hale@example.com")).toBeInTheDocument();
  });

  it("shows the synthetic employee identity for the employee role", () => {
    render(<UserMenu identity={DEMO_IDENTITIES.employee} />);

    openMenu("Demo user menu: Amara Okafor");

    const menu = screen.getByRole("menu");
    expect(within(menu).getByText("Demo user")).toBeInTheDocument();
    expect(within(menu).getByText("Amara Okafor")).toBeInTheDocument();
    expect(within(menu).getByText("amara.okafor@example.com")).toBeInTheDocument();
  });

  it("labels the view switch as demo only and links to both areas", () => {
    render(<UserMenu identity={DEMO_IDENTITIES.manager} />);

    openMenu("Demo user menu: Marcus Hale");

    expect(screen.getByText("Switch view")).toBeInTheDocument();
    expect(screen.getByText(/Demo only: nobody is signed in or out/)).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Manager view" })).toHaveAttribute(
      "href",
      "/manager",
    );
    expect(screen.getByRole("menuitem", { name: "Employee view" })).toHaveAttribute(
      "href",
      "/employee",
    );
  });

  it("signs out by linking to /login", () => {
    render(<UserMenu identity={DEMO_IDENTITIES.manager} />);

    openMenu("Demo user menu: Marcus Hale");

    expect(screen.getByRole("menuitem", { name: "Sign out" })).toHaveAttribute(
      "href",
      "/login",
    );
  });
});

describe("UserMenu design", () => {
  it("shows an avatar with initials, the name, role and a muted email", () => {
    render(<UserMenu identity={DEMO_IDENTITIES.manager} currentRole="manager" />);
    openMenu("Demo user menu: Marcus Hale");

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
    expect(within(menu).getByText("Demo user")).toBeInTheDocument();
  });

  it("gives the menu rows a 44px minimum height and a 15px label", () => {
    render(<UserMenu identity={DEMO_IDENTITIES.manager} currentRole="manager" />);
    openMenu("Demo user menu: Marcus Hale");

    for (const name of ["Manager view", "Employee view", "Sign out"]) {
      const item = screen.getByRole("menuitem", { name });
      expect(item, name).toHaveClass("min-h-11", "text-[0.9375rem]");
    }
  });

  it("labels the section Switch view and gives each option an icon", () => {
    render(<UserMenu identity={DEMO_IDENTITIES.manager} currentRole="manager" />);
    openMenu("Demo user menu: Marcus Hale");

    expect(screen.getByText("Switch view")).toHaveClass("uppercase");
    for (const name of ["Manager view", "Employee view", "Sign out"]) {
      const icon = screen.getByRole("menuitem", { name }).querySelector("svg");
      expect(icon, name).not.toBeNull();
      expect(icon).toHaveAttribute("aria-hidden", "true");
    }
  });

  it("marks only the current view with aria-current and a check, not just colour", () => {
    render(<UserMenu identity={DEMO_IDENTITIES.manager} currentRole="manager" />);
    openMenu("Demo user menu: Marcus Hale");

    const manager = screen.getByRole("menuitem", { name: "Manager view" });
    const employee = screen.getByRole("menuitem", { name: "Employee view" });
    expect(manager).toHaveAttribute("aria-current", "page");
    expect(manager.querySelectorAll("svg")).toHaveLength(2);
    expect(employee).not.toHaveAttribute("aria-current");
    expect(employee.querySelectorAll("svg")).toHaveLength(1);
  });

  it("marks the employee view as current for the employee role", () => {
    render(<UserMenu identity={DEMO_IDENTITIES.employee} currentRole="employee" />);
    openMenu("Demo user menu: Amara Okafor");

    expect(screen.getByRole("menuitem", { name: "Employee view" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("menuitem", { name: "Manager view" })).not.toHaveAttribute(
      "aria-current",
    );
  });

  it("marks no view as current when none is given", () => {
    render(<UserMenu identity={DEMO_IDENTITIES.manager} />);
    openMenu("Demo user menu: Marcus Hale");

    for (const item of screen.getAllByRole("menuitem")) {
      expect(item).not.toHaveAttribute("aria-current");
    }
  });

  it("keeps Sign out neutral until hovered or focused, then a restrained destructive tint", () => {
    render(<UserMenu identity={DEMO_IDENTITIES.manager} currentRole="manager" />);
    openMenu("Demo user menu: Marcus Hale");

    const signOut = screen.getByRole("menuitem", { name: "Sign out" });
    expect(signOut.className).not.toMatch(/(^|\s)text-destructive/);
    expect(signOut.className).toContain("focus:bg-destructive/10");
    expect(signOut.className).toContain("focus:text-destructive!");
  });

  it("uses a compact width", () => {
    render(<UserMenu identity={DEMO_IDENTITIES.manager} currentRole="manager" />);
    openMenu("Demo user menu: Marcus Hale");

    expect(screen.getByRole("menu")).toHaveClass("w-[17.5rem]", "p-2");
  });
});

describe("UserMenu item styling", () => {
  it("gives every menu item a pointer cursor", () => {
    render(<UserMenu identity={DEMO_IDENTITIES.manager} />);
    openMenu("Demo user menu: Marcus Hale");

    for (const name of ["Manager view", "Employee view", "Sign out"]) {
      const item = screen.getByRole("menuitem", { name });
      expect(item.className, name).toContain("cursor-pointer");
      expect(item.className, name).not.toContain("cursor-default");
    }
  });

  it("shows the strong focus ring only in keyboard mode", () => {
    render(<UserMenu identity={DEMO_IDENTITIES.manager} />);
    openMenu("Demo user menu: Marcus Hale");

    const menu = screen.getByRole("menu");
    expect(menu).toHaveAttribute("data-input", "keyboard");
    const item = screen.getByRole("menuitem", { name: "Employee view" });
    // The ring utilities are gated on the menu's input mode, never plain `focus:`.
    expect(item.className).toContain("group-data-[input=keyboard]/menu:focus:shadow-");
    expect(item.className).not.toMatch(/(^|\s)focus:(ring|shadow)/);

    fireEvent.pointerMove(menu);
    expect(menu).toHaveAttribute("data-input", "pointer");

    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(menu).toHaveAttribute("data-input", "keyboard");
  });

  it("opens in pointer mode when the trigger is clicked with the mouse", () => {
    render(<UserMenu identity={DEMO_IDENTITIES.manager} />);
    const trigger = screen.getByRole("button", { name: "Demo user menu: Marcus Hale" });

    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: "mouse" });

    expect(screen.getByRole("menu")).toHaveAttribute("data-input", "pointer");
  });
});

describe("DEMO_IDENTITIES", () => {
  it("uses the synthetic manager and the first synthetic employee", () => {
    expect(DEMO_IDENTITIES.manager.name).toBe("Marcus Hale");
    expect(DEMO_IDENTITIES.employee.name).toBe("Amara Okafor");
    expect(DEMO_IDENTITIES.manager.email).toMatch(/@example\.com$/);
    expect(DEMO_IDENTITIES.employee.email).toMatch(/@example\.com$/);
  });
});
