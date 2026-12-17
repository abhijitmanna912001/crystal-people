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

    expect(screen.getByText("Demo only: switch view")).toBeInTheDocument();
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

describe("DEMO_IDENTITIES", () => {
  it("uses the synthetic manager and the first synthetic employee", () => {
    expect(DEMO_IDENTITIES.manager.name).toBe("Marcus Hale");
    expect(DEMO_IDENTITIES.employee.name).toBe("Amara Okafor");
    expect(DEMO_IDENTITIES.manager.email).toMatch(/@example\.com$/);
    expect(DEMO_IDENTITIES.employee.email).toMatch(/@example\.com$/);
  });
});
