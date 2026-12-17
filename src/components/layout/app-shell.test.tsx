import { render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

const pathname = vi.hoisted(() => ({ current: "/manager" }));

vi.mock("next/navigation", () => ({
  usePathname: () => pathname.current,
}));
vi.mock("next/link", () => import("@/test/next-link-mock"));
// The real RoleGuard and CurrentUserMenu are async Server Components, which a
// jsdom test can not render. Stand-ins record what the layouts ask of them.
vi.mock("@/features/auth/role-guard", () => ({
  RoleGuard: ({ role, children }: { role: string; children: ReactNode }) => (
    <div data-testid="role-guard" data-role={role}>
      {children}
    </div>
  ),
}));
vi.mock("@/features/auth/current-user-menu", () => ({
  CurrentUserMenu: () => <button type="button">User menu stand-in</button>,
}));
vi.mock("@/features/auth/actions", () => ({ signOut: vi.fn(), signInAsDemo: vi.fn() }));

import EmployeeLayout from "@/app/(employee)/layout";
import ManagerLayout from "@/app/(manager)/layout";
import { SYNTHETIC_DATA_NOTICE } from "@/features/employees/synthetic-notice";

import { AppShell } from "./app-shell";

describe("AppShell", () => {
  it.each([
    ["manager", "/manager", "Overview"],
    ["employee", "/employee", "My Performance"],
  ] as const)("renders the %s shell", (role, path, linkName) => {
    pathname.current = path;
    render(
      <AppShell role={role} userMenu={<button type="button">Menu slot</button>}>
        <h1>Page content</h1>
      </AppShell>,
    );

    expect(screen.getByRole("note")).toHaveTextContent(SYNTHETIC_DATA_NOTICE);
    const nav = screen.getByRole("navigation", { name: "Primary" });
    expect(within(nav).getByRole("link", { name: linkName })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("main")).toContainElement(
      screen.getByRole("heading", { name: "Page content" }),
    );
    expect(screen.getByRole("button", { name: "Open navigation" })).toBeInTheDocument();
  });

  it("puts the user menu slot in the header, and nothing identity-related of its own", () => {
    render(
      <AppShell role="manager" userMenu={<button type="button">Menu slot</button>}>
        <p>content</p>
      </AppShell>,
    );

    expect(within(screen.getByRole("banner")).getByRole("button", { name: "Menu slot" })).toBeInTheDocument();
    expect(screen.queryByText(/Marcus Hale|Amara Okafor/)).not.toBeInTheDocument();
  });

  it("has a skip link that targets the main landmark", () => {
    render(
      <AppShell role="manager" userMenu={null}>
        <p>content</p>
      </AppShell>,
    );
    const skip = screen.getByRole("link", { name: "Skip to main content" });

    expect(skip).toHaveAttribute("href", "#main-content");
    expect(screen.getByRole("main")).toHaveAttribute("id", "main-content");
  });

  it("puts the sample-data banner before the header and navigation", () => {
    render(
      <AppShell role="manager" userMenu={null}>
        <p>content</p>
      </AppShell>,
    );
    const banner = screen.getByRole("note");
    const header = screen.getByRole("banner");

    expect(
      banner.compareDocumentPosition(header) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});

describe("route group layouts", () => {
  // The layouts only pass their props through, so a cast keeps the test short.
  const manager = ManagerLayout as (p: { children: ReactNode }) => ReactNode;
  const employee = EmployeeLayout as (p: { children: ReactNode }) => ReactNode;

  it("manager layout uses the manager shell and guards the page with the manager role", () => {
    pathname.current = "/manager";
    render(manager({ children: <p>inside</p> }));

    expect(screen.getByText("Manager view")).toBeInTheDocument();
    expect(screen.getByTestId("role-guard")).toHaveAttribute("data-role", "manager");
    expect(screen.getByTestId("role-guard")).toHaveTextContent("inside");
    expect(screen.getByRole("main")).toHaveTextContent("inside");
  });

  it("employee layout uses the employee shell and guards the page with the employee role", () => {
    pathname.current = "/employee";
    render(employee({ children: <p>inside</p> }));

    expect(screen.getByText("Employee view")).toBeInTheDocument();
    expect(screen.getByTestId("role-guard")).toHaveAttribute("data-role", "employee");
    expect(screen.getByRole("main")).toHaveTextContent("inside");
  });

  it.each([
    ["manager", manager],
    ["employee", employee],
  ] as const)("the %s layout shows the user menu in the header", (_name, layout) => {
    pathname.current = "/manager";
    render(layout({ children: <p>inside</p> }));

    expect(
      within(screen.getByRole("banner")).getByRole("button", { name: "User menu stand-in" }),
    ).toBeInTheDocument();
  });

  it("layouts are synchronous (they return elements, not promises)", () => {
    expect(manager({ children: null })).not.toBeInstanceOf(Promise);
    expect(employee({ children: null })).not.toBeInstanceOf(Promise);
  });

  it("the page content sits inside the role guard, never beside it", () => {
    pathname.current = "/manager";
    render(manager({ children: <p>manager only</p> }));

    expect(screen.getByTestId("role-guard")).toContainElement(screen.getByText("manager only"));
  });
});
