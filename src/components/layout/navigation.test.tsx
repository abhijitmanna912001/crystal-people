import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const pathname = vi.hoisted(() => ({ current: "/manager" }));

vi.mock("next/navigation", () => ({
  usePathname: () => pathname.current,
}));
vi.mock("next/link", () => import("@/test/next-link-mock"));

import { DesktopSidebar } from "./desktop-sidebar";
import { MobileNav } from "./mobile-nav";
import { NavLinks } from "./nav-links";

beforeEach(() => {
  pathname.current = "/manager";
});

describe("NavLinks", () => {
  it("shows only the manager link for the manager role", () => {
    render(<NavLinks role="manager" />);

    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Overview" })).toHaveAttribute("href", "/manager");
  });

  it("shows only the employee link for the employee role", () => {
    pathname.current = "/employee";
    render(<NavLinks role="employee" />);

    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.getByRole("link", { name: "My Performance" })).toHaveAttribute(
      "href",
      "/employee",
    );
  });

  it("marks the link for the current page with aria-current", () => {
    render(<NavLinks role="manager" />);

    expect(screen.getByRole("link", { name: "Overview" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("gives only the active link a non-colour indicator bar", () => {
    render(<NavLinks role="manager" />);
    expect(screen.getByRole("link", { name: "Overview" }).className).toContain(
      "shadow-[inset_3px_0_0_var(--primary)]",
    );

    pathname.current = "/employee";
    render(<NavLinks role="manager" />);
    const inactive = screen.getAllByRole("link", { name: "Overview" })[1];
    expect(inactive.className).not.toContain("inset_3px");
  });

  it("keeps the link active on a nested path", () => {
    pathname.current = "/manager/team";
    render(<NavLinks role="manager" />);

    expect(screen.getByRole("link", { name: "Overview" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("does not mark the link active on another area or a lookalike path", () => {
    pathname.current = "/employee";
    const { rerender } = render(<NavLinks role="manager" />);
    expect(screen.getByRole("link", { name: "Overview" })).not.toHaveAttribute("aria-current");

    pathname.current = "/manager-archive";
    rerender(<NavLinks role="manager" />);
    expect(screen.getByRole("link", { name: "Overview" })).not.toHaveAttribute("aria-current");
  });

  it("calls onNavigate when a link is clicked", () => {
    const onNavigate = vi.fn();
    render(<NavLinks role="manager" onNavigate={onNavigate} />);

    fireEvent.click(screen.getByRole("link", { name: "Overview" }));

    expect(onNavigate).toHaveBeenCalledTimes(1);
  });
});

describe("DesktopSidebar", () => {
  it("is a labelled navigation landmark that is hidden below md", () => {
    render(<DesktopSidebar role="manager" />);
    const nav = screen.getByRole("navigation", { name: "Primary" });

    expect(nav).toHaveClass("hidden", "md:flex");
  });

  it("labels the area, without any demo-only wording", () => {
    render(<DesktopSidebar role="employee" />);

    expect(screen.getByText("Employee view")).toBeInTheDocument();

    expect(screen.queryByText(/demo only/i)).not.toBeInTheDocument();
  });

  it("contains the links for its role", () => {
    render(<DesktopSidebar role="manager" />);
    const nav = screen.getByRole("navigation", { name: "Primary" });

    expect(within(nav).getByRole("link", { name: "Overview" })).toBeInTheDocument();
  });
});

describe("MobileNav", () => {
  it("has a trigger with an accessible name that is hidden from md up", () => {
    render(<MobileNav role="manager" />);
    const trigger = screen.getByRole("button", { name: "Open navigation" });

    expect(trigger).toHaveClass("md:hidden");
  });

  it("is closed initially", () => {
    render(<MobileNav role="manager" />);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Overview" })).not.toBeInTheDocument();
  });

  it("opens with a title, description and the navigation links", () => {
    render(<MobileNav role="manager" />);

    fireEvent.click(screen.getByRole("button", { name: "Open navigation" }));

    const dialog = screen.getByRole("dialog", { name: "Navigation" });
    expect(dialog).toHaveAccessibleDescription("Manager view. Choose a page.");
    const nav = within(dialog).getByRole("navigation", { name: "Mobile" });
    expect(within(nav).getByRole("link", { name: "Overview" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("closes when a link is clicked", () => {
    render(<MobileNav role="manager" />);
    fireEvent.click(screen.getByRole("button", { name: "Open navigation" }));

    fireEvent.click(screen.getByRole("link", { name: "Overview" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("closes on Escape and returns focus to the trigger", async () => {
    render(<MobileNav role="manager" />);
    const trigger = screen.getByRole("button", { name: "Open navigation" });
    trigger.focus();
    fireEvent.click(trigger);
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    // Radix restores focus in a timer after the content unmounts.
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("closes with the Close button", () => {
    render(<MobileNav role="manager" />);
    fireEvent.click(screen.getByRole("button", { name: "Open navigation" }));

    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
