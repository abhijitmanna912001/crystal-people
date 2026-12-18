import "server-only";

import { cache } from "react";

import type { TeamMember } from "@/features/reviews/team-overview";
import { requireEmployee, requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { queryError } from "@/lib/supabase/query-error";
import { isUuid } from "@/lib/uuid";
import type { Employee } from "@/types/performance";

import { toEmployee, toTeamMember } from "./mappers";

// Reads people from the database as the signed-in user, so Postgres RLS decides
// what comes back: a manager sees every employee, an employee sees only their
// own row. These functions add a role check of their own on top (never instead
// of RLS) and never use a service-role key. No `use cache`: every result is
// specific to the person asking. `React.cache` only de-duplicates within one
// request.

/** Every employee, for the manager dashboard. Managers only; anyone else is redirected. */
export const listTeamMembers = cache(async (): Promise<TeamMember[]> => {
  await requireRole("manager");
  const supabase = await createClient();

  // The manager's own record is not a person to review, so it is left out.
  const { data, error } = await supabase
    .from("employees")
    .select("id, name, department, job_title")
    .eq("role", "employee")
    .order("name");
  if (error) throw queryError("load the team", error);

  return data.map(toTeamMember);
});

/**
 * One employee, or `null` when there is none the caller may see. RLS makes
 * "someone else's record" and "no such record" look the same, so an employee
 * asking for a colleague learns nothing. A malformed id is `null` without a query.
 */
export const getEmployee = cache(async (employeeId: string): Promise<Employee | null> => {
  await requireEmployee();
  if (!isUuid(employeeId)) return null;
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("employees")
    .select("id, name, email, department, job_title, start_month")
    .eq("id", employeeId)
    .eq("role", "employee")
    .maybeSingle();
  if (error) throw queryError("load the employee", error);

  return data ? toEmployee(data) : null;
});

/**
 * The signed-in EMPLOYEE's own record (for their start month). Takes no id: it
 * is the session's. Throws, instead of returning `null`, when the record can
 * not be read: the session already resolved to this employee, so a missing row
 * is a fault, not "not found".
 */
export const getMyEmployee = cache(async (): Promise<Employee> => {
  const me = await requireRole("employee");
  const employee = await getEmployee(me.id);
  if (!employee) throw new Error("Could not load your employee record.");
  return employee;
});
