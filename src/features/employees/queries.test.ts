// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireRole: vi.fn(),
  requireEmployee: vi.fn(),
  createClient: vi.fn(),
  from: vi.fn(),
  select: vi.fn(),
  eq: vi.fn(),
  order: vi.fn(),
  maybeSingle: vi.fn(),
}));

vi.mock("@/lib/auth/session", () => ({
  requireRole: mocks.requireRole,
  requireEmployee: mocks.requireEmployee,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));

import { getEmployee, getMyEmployee, listTeamMembers } from "./queries";

const ID = "e0000000-0000-4000-8000-000000000013";
const ROW = {
  id: ID,
  name: "Mateo Silva",
  email: "mateo.silva@example.com",
  department: "Design",
  job_title: "Visual Designer",
  start_month: "2026-12-01",
};

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.requireRole.mockResolvedValue({ role: "manager" });
  mocks.requireEmployee.mockResolvedValue({ role: "manager" });
  // from().select().eq().order() and from().select().eq().eq().maybeSingle()
  const chain = { eq: mocks.eq, order: mocks.order, maybeSingle: mocks.maybeSingle };
  mocks.eq.mockReturnValue(chain);
  mocks.order.mockResolvedValue({ data: [], error: null });
  mocks.maybeSingle.mockResolvedValue({ data: ROW, error: null });
  mocks.select.mockReturnValue(chain);
  mocks.from.mockReturnValue({ select: mocks.select });
  mocks.createClient.mockResolvedValue({ from: mocks.from });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("listTeamMembers", () => {
  it("requires the manager role, and reads nothing for anyone else", async () => {
    mocks.requireRole.mockRejectedValue(new Error("NEXT_REDIRECT:/employee"));

    await expect(listTeamMembers()).rejects.toThrow("NEXT_REDIRECT:/employee");

    expect(mocks.requireRole).toHaveBeenCalledWith("manager");
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("reads only the dashboard columns (no email, no start month), employees only, sorted by name", async () => {
    await listTeamMembers();

    expect(mocks.from).toHaveBeenCalledWith("employees");
    expect(mocks.select).toHaveBeenCalledWith("id, name, department, job_title");
    expect(mocks.eq).toHaveBeenCalledWith("role", "employee");
    expect(mocks.order).toHaveBeenCalledWith("name");
  });

  it("maps rows to team members", async () => {
    mocks.order.mockResolvedValue({
      data: [{ id: ID, name: "Mateo Silva", department: "Design", job_title: "Visual Designer" }],
      error: null,
    });

    await expect(listTeamMembers()).resolves.toEqual([
      { id: ID, name: "Mateo Silva", jobTitle: "Visual Designer", department: "Design" },
    ]);
  });

  it("returns an empty team, not an error, when RLS shows nobody", async () => {
    await expect(listTeamMembers()).resolves.toEqual([]);
  });

  it("throws a generic error, logging only the code, when the database fails", async () => {
    mocks.order.mockResolvedValue({ data: null, error: { code: "57014", message: "SECRET detail" } });

    await expect(listTeamMembers()).rejects.toThrow("Could not load the team.");

    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).toContain("57014");
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("SECRET");
  });
});

describe("getEmployee", () => {
  it("requires a signed-in employee record", async () => {
    mocks.requireEmployee.mockRejectedValue(new Error("NEXT_REDIRECT:/login"));

    await expect(getEmployee(ID)).rejects.toThrow("NEXT_REDIRECT:/login");

    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("reads one employee by id, as an employee (never a manager row), with explicit columns", async () => {
    await getEmployee(ID);

    expect(mocks.from).toHaveBeenCalledWith("employees");
    expect(mocks.select).toHaveBeenCalledWith("id, name, email, department, job_title, start_month");
    expect(mocks.eq).toHaveBeenCalledWith("id", ID);
    expect(mocks.eq).toHaveBeenCalledWith("role", "employee");
  });

  it("maps the row to an Employee", async () => {
    await expect(getEmployee(ID)).resolves.toEqual({
      id: ID,
      name: "Mateo Silva",
      email: "mateo.silva@example.com",
      department: "Design",
      jobTitle: "Visual Designer",
      startMonth: "2026-12",
    });
  });

  it("returns null when there is no such employee or RLS hides it (the two look alike)", async () => {
    mocks.maybeSingle.mockResolvedValue({ data: null, error: null });

    await expect(getEmployee(ID)).resolves.toBeNull();
  });

  it.each(["emp-013", "", "x'; drop table employees; --", "../etc/passwd", "e0000000-0000-4000-8000-00000000001"])(
    "returns null for the malformed id %j without querying",
    async (id) => {
      await expect(getEmployee(id)).resolves.toBeNull();

      expect(mocks.createClient).not.toHaveBeenCalled();
    },
  );

  it("throws a generic error when the database fails", async () => {
    mocks.maybeSingle.mockResolvedValue({ data: null, error: { code: "XX000", message: "SECRET" } });

    await expect(getEmployee(ID)).rejects.toThrow("Could not load the employee.");
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("SECRET");
  });
});

describe("getMyEmployee", () => {
  it("requires the employee role and reads the session's own record", async () => {
    mocks.requireRole.mockResolvedValue({ id: ID, role: "employee" });

    await expect(getMyEmployee()).resolves.toMatchObject({ id: ID, name: "Mateo Silva", startMonth: "2026-12" });

    expect(mocks.requireRole).toHaveBeenCalledWith("employee");
    expect(mocks.eq).toHaveBeenCalledWith("id", ID);
    expect(getMyEmployee.length).toBe(0); // takes no argument at all
  });

  it("reads nothing for a manager or a visitor", async () => {
    mocks.requireRole.mockRejectedValue(new Error("NEXT_REDIRECT:/manager"));
    await expect(getMyEmployee()).rejects.toThrow("NEXT_REDIRECT:/manager");
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("fails loudly, not as 'not found', when the record can not be read", async () => {
    mocks.requireRole.mockResolvedValue({ id: ID, role: "employee" });
    mocks.maybeSingle.mockResolvedValue({ data: null, error: null });
    await expect(getMyEmployee()).rejects.toThrow("Could not load your employee record.");
  });
});
