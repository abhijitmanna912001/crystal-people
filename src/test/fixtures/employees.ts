// TEST FIXTURES. SYNTHETIC DATA. Application code must never import this file
// (an ESLint rule and a guard test enforce it): the app reads people from the
// database. These invented people are kept for unit tests, and as the reference
// that supabase/seed.sql was generated from, so a later integration test can
// check that the seeded database still matches. Every name, email and job title
// below is invented. Addresses use example.com, a domain reserved for
// documentation, so none of it can belong to a real person.

import type { Employee } from "@/types/performance";


/** The single demo reviewer. Not one of the 20 employees. */
export type MockManager = Pick<Employee, "id" | "name" | "email" | "jobTitle">;

export const MOCK_MANAGER: MockManager = {
  id: "mgr-001",
  name: "Marcus Hale",
  email: "marcus.hale@example.com",
  jobTitle: "Head of Operations",
};

export const DEPARTMENTS = [
  "Engineering",
  "Design",
  "Operations",
  "Customer Success",
  "Finance",
] as const;

export const MOCK_EMPLOYEES: readonly Employee[] = [
  // Full 12-month review histories
  {
    id: "emp-001",
    name: "Amara Okafor",
    email: "amara.okafor@example.com",
    department: "Engineering",
    jobTitle: "Senior Engineer",
    startMonth: "2024-08",
  },
  {
    id: "emp-002",
    name: "Bastian Lindqvist",
    email: "bastian.lindqvist@example.com",
    department: "Engineering",
    jobTitle: "Software Engineer",
    startMonth: "2025-03",
  },
  {
    id: "emp-003",
    name: "Camila Reyes",
    email: "camila.reyes@example.com",
    department: "Design",
    jobTitle: "Product Designer",
    startMonth: "2024-05",
  },
  {
    id: "emp-004",
    name: "Dmitri Vasko",
    email: "dmitri.vasko@example.com",
    department: "Operations",
    jobTitle: "Operations Analyst",
    startMonth: "2024-11",
  },
  {
    id: "emp-005",
    name: "Esme Whitfield",
    email: "esme.whitfield@example.com",
    department: "Customer Success",
    jobTitle: "Customer Success Lead",
    startMonth: "2024-07",
  },
  {
    id: "emp-006",
    name: "Farid Haddad",
    email: "farid.haddad@example.com",
    department: "Finance",
    jobTitle: "Financial Analyst",
    startMonth: "2024-02",
  },

  // Partial histories: joined during the review period
  {
    id: "emp-007",
    name: "Greta Novak",
    email: "greta.novak@example.com",
    department: "Engineering",
    jobTitle: "Software Engineer",
    startMonth: "2026-04",
  },
  {
    id: "emp-008",
    name: "Hiro Tanabe",
    email: "hiro.tanabe@example.com",
    department: "Design",
    jobTitle: "UX Researcher",
    startMonth: "2026-05",
  },
  {
    id: "emp-009",
    name: "Imani Cole",
    email: "imani.cole@example.com",
    department: "Operations",
    jobTitle: "Operations Coordinator",
    startMonth: "2026-07",
  },
  {
    id: "emp-010",
    name: "Jonas Eriksen",
    email: "jonas.eriksen@example.com",
    department: "Customer Success",
    jobTitle: "Support Specialist",
    startMonth: "2026-03",
  },
  {
    id: "emp-011",
    name: "Kavya Menon",
    email: "kavya.menon@example.com",
    department: "Engineering",
    jobTitle: "Junior Engineer",
    startMonth: "2026-08",
  },
  {
    id: "emp-012",
    name: "Lucia Ferraro",
    email: "lucia.ferraro@example.com",
    department: "Finance",
    jobTitle: "Accounts Associate",
    startMonth: "2026-09",
  },

  // New joiners with no reviews yet
  {
    id: "emp-013",
    name: "Mateo Silva",
    email: "mateo.silva@example.com",
    department: "Design",
    jobTitle: "Visual Designer",
    startMonth: "2026-12",
  },
  {
    id: "emp-014",
    name: "Nadia Petrov",
    email: "nadia.petrov@example.com",
    department: "Operations",
    jobTitle: "Logistics Coordinator",
    startMonth: "2026-12",
  },

  // Histories with missing months in the middle
  {
    id: "emp-015",
    name: "Oliver Brandt",
    email: "oliver.brandt@example.com",
    department: "Engineering",
    jobTitle: "Senior Engineer",
    startMonth: "2024-12",
  },
  {
    id: "emp-016",
    name: "Priya Raman",
    email: "priya.raman@example.com",
    department: "Customer Success",
    jobTitle: "Customer Success Manager",
    startMonth: "2025-07",
  },
  {
    id: "emp-017",
    name: "Quentin Dubois",
    email: "quentin.dubois@example.com",
    department: "Finance",
    jobTitle: "Finance Associate",
    startMonth: "2025-04",
  },
  {
    id: "emp-018",
    name: "Rosa Delgado",
    email: "rosa.delgado@example.com",
    department: "Operations",
    jobTitle: "Operations Lead",
    startMonth: "2025-08",
  },

  // Long history, this month's review still pending
  {
    id: "emp-019",
    name: "Sven Holmgren",
    email: "sven.holmgren@example.com",
    department: "Design",
    jobTitle: "Design Lead",
    startMonth: "2024-10",
  },

  // Recent joiner with a gap
  {
    id: "emp-020",
    name: "Tessa Whitaker",
    email: "tessa.whitaker@example.com",
    department: "Customer Success",
    jobTitle: "Customer Success Manager",
    startMonth: "2026-07",
  },
];

/** Returns the employee with this id, or `undefined`. */
export function getEmployeeById(id: string): Employee | undefined {
  return MOCK_EMPLOYEES.find((employee) => employee.id === id);
}
