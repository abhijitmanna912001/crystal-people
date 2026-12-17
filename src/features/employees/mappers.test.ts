import { describe, expect, it } from "vitest";

import { toEmployee, toTeamMember, type EmployeeRow } from "./mappers";

const ROW: EmployeeRow = {
  id: "00000000-0000-4000-8000-000000000001",
  name: "Amara Okafor",
  email: "amara.okafor@example.com",
  department: "Engineering",
  job_title: "Senior Engineer",
  start_month: "2024-08-01",
};

describe("toEmployee", () => {
  it("maps columns to the Employee type", () => {
    expect(toEmployee(ROW)).toEqual({
      id: "00000000-0000-4000-8000-000000000001",
      name: "Amara Okafor",
      email: "amara.okafor@example.com",
      department: "Engineering",
      jobTitle: "Senior Engineer",
      startMonth: "2024-08",
    });
  });

  it("does not copy columns that are not in the domain type", () => {
    const wide = { ...ROW, role: "manager", auth_user_id: "secret-id" } as EmployeeRow;
    expect(Object.keys(toEmployee(wide)).sort()).toEqual(
      ["department", "email", "id", "jobTitle", "name", "startMonth"],
    );
  });

  it("throws on a start month that is not a first-of-month date", () => {
    expect(() => toEmployee({ ...ROW, start_month: "2024-08-15" })).toThrow(RangeError);
  });
});

describe("toTeamMember", () => {
  it("keeps only what the dashboard shows: no email, no start month", () => {
    const member = toTeamMember({
      id: ROW.id,
      name: ROW.name,
      department: ROW.department,
      job_title: ROW.job_title,
      ...({ email: ROW.email, start_month: ROW.start_month } as object),
    });

    expect(member).toEqual({
      id: ROW.id,
      name: "Amara Okafor",
      jobTitle: "Senior Engineer",
      department: "Engineering",
    });
    expect(JSON.stringify(member)).not.toContain("@");
  });
});
