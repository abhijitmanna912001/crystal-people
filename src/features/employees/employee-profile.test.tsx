import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { getEmployeeById } from "@/features/employees/mock-data";

import { EmployeeProfile } from "./employee-profile";

describe("EmployeeProfile", () => {
  it("shows job title, department, email and start month", () => {
    const employee = getEmployeeById("emp-016");
    if (!employee) throw new Error("Missing emp-016");

    render(<EmployeeProfile employee={employee} />);

    expect(screen.getByRole("heading", { level: 2, name: "Profile" })).toBeInTheDocument();
    expect(screen.getByText("Job title").nextSibling).toHaveTextContent("Customer Success Manager");
    expect(screen.getByText("Department").nextSibling).toHaveTextContent("Customer Success");
    expect(screen.getByText("Email").nextSibling).toHaveTextContent("priya.raman@example.com");
    expect(screen.getByText("Started").nextSibling).toHaveTextContent("July 2025");
  });
});
