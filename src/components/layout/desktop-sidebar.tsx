import { NavLinks } from "./nav-links";
import { ROLE_LABELS, type AppRole } from "./nav-config";

/** Sidebar navigation. Hidden below the `md` breakpoint, where the drawer is used. */
export function DesktopSidebar({ role }: { role: AppRole }) {
  return (
    <nav
      aria-label="Primary"
      className="hidden w-60 shrink-0 flex-col gap-4 border-r bg-card p-4 md:flex"
    >
      <p className="px-3 text-xs font-medium text-muted-foreground">
        {ROLE_LABELS[role]} (demo only)
      </p>
      <NavLinks role={role} />
    </nav>
  );
}
