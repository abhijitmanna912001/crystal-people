import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import LoginPage from "./page";

describe("login placeholder", () => {
  it("shows a heading and says the sign-in UI comes later", () => {
    render(<LoginPage />);

    expect(screen.getByRole("heading", { level: 1, name: "Sign in" })).toBeInTheDocument();
    expect(screen.getByText(/Checkpoint 3/)).toBeInTheDocument();
  });

  it("contains no form, input or button", () => {
    const { container } = render(<LoginPage />);

    expect(container.querySelector("form")).toBeNull();
    expect(container.querySelector("input")).toBeNull();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
