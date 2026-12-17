"use client";

import { CheckIcon, ChevronDownIcon, LogOutIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

import type { DemoIdentity } from "./demo-identities";
import { NAV_ITEMS, type AppRole } from "./nav-config";

// ---- Item styling ---------------------------------------------------------
//
// Radix highlights (and focuses) an item on mouse hover as well as on arrow
// keys, so the primitive's `focus:bg-accent` is the hover surface: a subtle
// tint, with no border or ring.
//
// Keyboard focus needs a stronger cue. The menu tracks how it is being used
// (`data-input`), and only in keyboard mode does the focused item also get the
// 3px primary inset bar, the same indicator the sidebar uses for the active
// page (5.4:1 on the popover, 4.5:1 on the accent tint). A box-shadow is
// independent of the primitive's `outline-hidden`, so the two cannot conflict.
const KEYBOARD_FOCUS =
  "group-data-[input=keyboard]/menu:focus:shadow-[inset_3px_0_0_var(--primary)]";

// Spacing scale (4px base): 8px menu padding, 12px horizontal inset, 8px between
// sections. Rows are 44px tall; labels are 15px.
const ITEM = cn(
  "min-h-11 cursor-pointer gap-3 px-3 py-2 text-[0.9375rem]",
  KEYBOARD_FOCUS,
);

// Sign out stays neutral until it is hovered or focused, then turns a quiet
// destructive tint. The primitive paints a focused item's children with the
// accent foreground through a more specific selector
// (`not-data-[variant=destructive]:focus:**:text-accent-foreground`), so the
// icon and text recolour needs `!` to win.
const SIGN_OUT = cn(
  ITEM,
  "focus:bg-destructive/10 focus:text-destructive! focus:**:text-destructive!",
);

type InputMode = "keyboard" | "pointer";

/** The two switchable demo views, with the same icons the navigation uses. */
const VIEWS: readonly { role: AppRole; label: string; href: string }[] = [
  { role: "manager", label: "Manager view", href: NAV_ITEMS.manager[0].href },
  { role: "employee", label: "Employee view", href: NAV_ITEMS.employee[0].href },
];
const VIEW_ICONS = {
  manager: NAV_ITEMS.manager[0].icon,
  employee: NAV_ITEMS.employee[0].icon,
} as const;

function initialsOf(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");
}

type UserMenuProps = {
  identity: DemoIdentity;
  /** The view being shown. It is marked as current in the menu. */
  currentRole?: AppRole;
};

/**
 * Demo-only user menu. It shows a static synthetic identity and plain links.
 * Nothing is stored and nobody is signed in or out.
 */
export function UserMenu({ identity, currentRole }: UserMenuProps) {
  const [inputMode, setInputMode] = useState<InputMode>("pointer");
  const initials = initialsOf(identity.name);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          className="max-w-56 gap-2 px-2"
          aria-label={`Demo user menu: ${identity.name}`}
          onKeyDown={() => setInputMode("keyboard")}
          onPointerDown={() => setInputMode("pointer")}
        >
          <span
            aria-hidden="true"
            className="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-semibold text-accent-foreground"
          >
            {initials}
          </span>
          <span aria-hidden="true" className="hidden truncate sm:inline">
            {identity.name}
          </span>
          <ChevronDownIcon aria-hidden="true" className="text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={8}
        collisionPadding={8}
        className="group/menu w-[17.5rem] p-2"
        data-input={inputMode}
        onKeyDown={() => setInputMode("keyboard")}
        onPointerMove={() => setInputMode("pointer")}
      >
        {/* Profile: avatar, name (16px semibold), then role and email (13px muted). */}
        <div className="flex items-center gap-3.5 px-3 pt-2 pb-3">
          <span
            aria-hidden="true"
            className="flex size-10 shrink-0 items-center justify-center rounded-full bg-accent text-sm font-semibold text-accent-foreground"
          >
            {initials}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <p className="truncate text-base leading-6 font-semibold">{identity.name}</p>
              <span className="shrink-0 rounded-full bg-muted px-2 text-[11px] leading-5 font-medium text-muted-foreground">
                Demo user
              </span>
            </div>
            <p className="mt-0.5 truncate text-[0.8125rem] leading-5 text-muted-foreground">
              {identity.jobTitle}
            </p>
            <p className="truncate text-[0.8125rem] leading-5 text-muted-foreground">
              {identity.email}
            </p>
          </div>
        </div>

        <DropdownMenuSeparator className="-mx-2 my-2" />

        <DropdownMenuGroup>
          <DropdownMenuLabel className="px-3 pt-1 pb-1.5 text-xs font-semibold tracking-wider uppercase">
            Switch view
          </DropdownMenuLabel>
          {VIEWS.map((view) => {
            const Icon = VIEW_ICONS[view.role];
            const current = view.role === currentRole;
            return (
              <DropdownMenuItem
                key={view.role}
                asChild
                className={cn(ITEM, current && "bg-muted font-medium")}
              >
                <Link href={view.href} aria-current={current ? "page" : undefined}>
                  <Icon aria-hidden="true" className="text-muted-foreground" />
                  {view.label}
                  {current ? (
                    <CheckIcon aria-hidden="true" className="ml-auto text-primary" />
                  ) : null}
                </Link>
              </DropdownMenuItem>
            );
          })}
          {/* Keeps the "demo only" disclosure the old label carried. */}
          <p className="px-3 pt-1.5 pb-1 text-[0.8125rem] leading-5 text-muted-foreground">
            Demo only: nobody is signed in or out.
          </p>
        </DropdownMenuGroup>

        <DropdownMenuSeparator className="-mx-2 my-2" />

        <DropdownMenuItem asChild className={SIGN_OUT}>
          <Link href="/login">
            <LogOutIcon aria-hidden="true" className="text-muted-foreground" />
            Sign out
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
