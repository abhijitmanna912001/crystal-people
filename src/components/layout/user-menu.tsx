"use client";

import { ChevronDownIcon } from "lucide-react";
import Link from "next/link";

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

import type { DemoIdentity } from "./demo-identities";

// The highlighted menu item is only a bg-accent tint (1.19:1 against the
// popover). A primary inset ring (5.4:1 on popover, 4.5:1 on accent) makes the
// focused item identifiable. A box-shadow ring is independent of the primitive's
// `outline-hidden`, so the two cannot conflict.
const ITEM_FOCUS = "focus:ring-2 focus:ring-inset focus:ring-ring";

function initialsOf(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");
}

/**
 * Demo-only user menu. It shows a static synthetic identity and plain links.
 * Nothing is stored and nobody is signed in or out.
 */
export function UserMenu({ identity }: { identity: DemoIdentity }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          className="max-w-56 gap-2 px-2"
          aria-label={`Demo user menu: ${identity.name}`}
        >
          <span
            aria-hidden="true"
            className="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-semibold text-accent-foreground"
          >
            {initialsOf(identity.name)}
          </span>
          <span aria-hidden="true" className="hidden truncate sm:inline">
            {identity.name}
          </span>
          <ChevronDownIcon aria-hidden="true" className="text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel>Demo user</DropdownMenuLabel>
        <div className="px-1.5 pb-1.5">
          <p className="text-sm font-medium">{identity.name}</p>
          <p className="text-xs text-muted-foreground">{identity.jobTitle}</p>
          <p className="truncate text-xs text-muted-foreground">{identity.email}</p>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel>Demo only: switch view</DropdownMenuLabel>
          <DropdownMenuItem asChild className={ITEM_FOCUS}>
            <Link href="/manager">Manager view</Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild className={ITEM_FOCUS}>
            <Link href="/employee">Employee view</Link>
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild className={ITEM_FOCUS}>
          <Link href="/login">Sign out</Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
