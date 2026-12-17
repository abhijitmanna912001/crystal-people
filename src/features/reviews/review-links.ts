import type { MonthKey } from "@/types/performance";

/** The employee's detail page. */
export function employeeHref(employeeId: string): string {
  return `/manager/employees/${employeeId}`;
}

/** The create/edit route for one employee and month. */
export function reviewHref(employeeId: string, month: MonthKey): string {
  return `${employeeHref(employeeId)}/review/${month}`;
}
