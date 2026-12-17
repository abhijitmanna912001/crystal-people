import { Card } from "@/components/ui/card";
import { formatMonth } from "@/features/reviews/months";
import type { Employee } from "@/types/performance";

/**
 * Profile details for one employee. A Server Component on purpose: the email
 * and the other fields are rendered to HTML here and never passed to a Client
 * Component. The email is a synthetic example.com address.
 */
export function EmployeeProfile({ employee }: { employee: Employee }) {
  const fields: readonly { label: string; value: string }[] = [
    { label: "Job title", value: employee.jobTitle },
    { label: "Department", value: employee.department },
    { label: "Email", value: employee.email },
    { label: "Started", value: formatMonth(employee.startMonth) },
  ];

  return (
    <section aria-labelledby={`profile-${employee.id}`}>
      <h2 id={`profile-${employee.id}`} className="mb-3 text-base font-semibold">
        Profile
      </h2>
      <Card className="px-4 shadow-card">
        <dl className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {fields.map((field) => (
            <div key={field.label} className="min-w-0">
              <dt className="text-xs text-muted-foreground">{field.label}</dt>
              <dd className="mt-0.5 text-sm font-medium break-words">{field.value}</dd>
            </div>
          ))}
        </dl>
      </Card>
    </section>
  );
}
