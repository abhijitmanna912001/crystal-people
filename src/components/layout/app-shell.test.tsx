import { render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

const pathname = vi.hoisted(() => ({ current: "/manager" }));

vi.mock("next/navigation", () => ({
  usePathname: () => pathname.current,
}));
vi.mock("next/link", () => import("@/test/next-link-mock"));

import EmployeeLayout from "@/app/(employee)/layout";
import ManagerLayout from "@/app/(manager)/layout";
import { SYNTHETIC_DATA_NOTICE } from "@/features/employees/mock-data";

import { AppShell } from "./app-shell";

describe("AppShell", () => {
  it.each([
    ["manager", "/manager", "Overview", "Marcus Hale"],
    ["employee", "/employee", "My Performance", "Amara Okafor"],
  ] as const)("renders the %s shell", (role, path, linkName, person) => {
    pathname.current = path;
    render(
      <AppShell role={role}>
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
    expect(
      screen.getByRole("button", { name: `Demo user menu: ${person}` }),
    ).toBeInTheDocument();
  });

  it("has a skip link that targets the main landmark", () => {
    render(
      <AppShell role="manager">
        <p>content</p>
      </AppShell>,
    );
    const skip = screen.getByRole("link", { name: "Skip to main content" });

    expect(skip).toHaveAttribute("href", "#main-content");
    expect(screen.getByRole("main")).toHaveAttribute("id", "main-content");
  });

  it("puts the sample-data banner before the header and navigation", () => {
    render(
      <AppShell role="manager">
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

  it("manager layout uses the manager shell", () => {
    pathname.current = "/manager";
    render(manager({ children: <p>inside</p> }));

    expect(screen.getByText("Manager view (demo only)")).toBeInTheDocument();
    expect(screen.getByRole("main")).toHaveTextContent("inside");
  });

  it("employee layout uses the employee shell", () => {
    pathname.current = "/employee";
    render(employee({ children: <p>inside</p> }));

    expect(screen.getByText("Employee view (demo only)")).toBeInTheDocument();
    expect(screen.getByRole("main")).toHaveTextContent("inside");
  });

  it("layouts are synchronous (they return elements, not promises)", () => {
    expect(manager({ children: null })).not.toBeInstanceOf(Promise);
    expect(employee({ children: null })).not.toBeInstanceOf(Promise);
  });
});
