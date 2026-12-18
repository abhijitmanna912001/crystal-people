import { LayoutDashboard, UserRound, type LucideIcon } from "lucide-react";

/** The two application areas, one per database role (employees.role). */
export type AppRole = "manager" | "employee";

export type NavItem = {
  label: string;
  href: string;
  icon: LucideIcon;
};

/** Single source of navigation for the sidebar and the mobile drawer. */
export const NAV_ITEMS: Readonly<Record<AppRole, readonly NavItem[]>> = {
  manager: [{ label: "Overview", href: "/manager", icon: LayoutDashboard }],
  employee: [{ label: "My Performance", href: "/employee", icon: UserRound }],
};

export const ROLE_LABELS: Readonly<Record<AppRole, string>> = {
  manager: "Manager view",
  employee: "Employee view",
};
