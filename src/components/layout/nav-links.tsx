"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { cn } from "@/lib/utils";

import { NAV_ITEMS, type AppRole } from "./nav-config";

type NavLinksProps = {
  role: AppRole;
  /** Called after a link is activated. The mobile drawer uses it to close. */
  onNavigate?: () => void;
};

function isActive(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** The navigation list shared by the desktop sidebar and the mobile drawer. */
export function NavLinks({ role, onNavigate }: NavLinksProps) {
  const pathname = usePathname();

  return (
    <ul className="flex flex-col gap-1">
      {NAV_ITEMS[role].map((item) => {
        const active = isActive(pathname, item.href);
        const Icon = item.icon;

        return (
          <li key={item.href}>
            <Link
              href={item.href}
              aria-current={active ? "page" : undefined}
              onClick={onNavigate}
              className={cn(
                "flex h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors",
                // The accent tint alone is only 1.19:1 against the card, so the
                // active page also gets a 3px primary bar (4.5:1+ on accent).
                active
                  ? "bg-accent text-accent-foreground shadow-[inset_3px_0_0_var(--primary)]"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              <Icon aria-hidden="true" className="size-4 shrink-0" />
              {item.label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
