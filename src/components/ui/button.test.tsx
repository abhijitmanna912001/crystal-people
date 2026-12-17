import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { Button } from "@/components/ui/button";

describe("Button", () => {
  it("renders an accessible button with its label", () => {
    render(<Button>Save review</Button>);

    expect(screen.getByRole("button", { name: "Save review" })).toBeInTheDocument();
  });

  it("uses the default variant and the 40px default size", () => {
    render(<Button>Save</Button>);
    const button = screen.getByRole("button", { name: "Save" });

    expect(button).toHaveAttribute("data-variant", "default");
    expect(button).toHaveAttribute("data-size", "default");
    expect(button).toHaveClass("h-10");
  });

  it.each([
    ["sm", "h-8"],
    ["default", "h-10"],
    ["lg", "h-11"],
  ] as const)("size %s applies %s", (size, heightClass) => {
    render(<Button size={size}>Action</Button>);

    expect(screen.getByRole("button", { name: "Action" })).toHaveClass(heightClass);
  });

  it("makes the icon size a 40px square", () => {
    render(
      <Button size="icon" aria-label="Close">
        x
      </Button>,
    );

    expect(screen.getByRole("button", { name: "Close" })).toHaveClass("size-10");
  });

  it("calls onClick when pressed", () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Press</Button>);

    fireEvent.click(screen.getByRole("button", { name: "Press" }));

    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("does not call onClick when disabled", () => {
    const onClick = vi.fn();
    render(
      <Button disabled onClick={onClick}>
        Press
      </Button>,
    );
    const button = screen.getByRole("button", { name: "Press" });

    fireEvent.click(button);

    expect(button).toBeDisabled();
    expect(onClick).not.toHaveBeenCalled();
  });

  it("renders the child element instead of a button with asChild", () => {
    render(
      <Button asChild>
        <a href="/manager">Dashboard</a>
      </Button>,
    );

    // The Radix Slot merges button styling onto the link: one element, a link.
    expect(screen.getByRole("link", { name: "Dashboard" })).toHaveAttribute(
      "href",
      "/manager",
    );
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
