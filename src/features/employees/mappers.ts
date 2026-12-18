// Pure mapping from a database row to the app's `Employee` domain type.
// No I/O and no Supabase client, so it is safe in Server and Client Components
// and easy to test.

import { dateToMonthKey } from "@/features/reviews/month-dates";
import type { TeamMember } from "@/features/reviews/team-overview";
import type { Tables } from "@/types/database";
import type { Employee } from "@/types/performance";

/**
 * The columns the app reads for an employee. Queries select exactly these, so
 * the row type is a `Pick`, not the whole table (no role, no login id).
 */
export type EmployeeRow = Pick<
  Tables<"employees">,
  "id" | "name" | "email" | "department" | "job_title" | "start_month"
>;

/** Converts snake_case columns to the `Employee` type. Throws `RangeError` for a corrupt `start_month`. */
export function toEmployee(row: EmployeeRow): Employee {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    department: row.department,
    jobTitle: row.job_title,
    startMonth: dateToMonthKey(row.start_month),
  };
}

/** The columns the dashboard reads for a team member: no email, no start month. */
export type TeamMemberRow = Pick<Tables<"employees">, "id" | "name" | "department" | "job_title">;

export function toTeamMember(row: TeamMemberRow): TeamMember {
  return { id: row.id, name: row.name, jobTitle: row.job_title, department: row.department };
}
