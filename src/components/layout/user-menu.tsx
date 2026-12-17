"use client";

import { ChevronDownIcon, CircleAlertIcon, LoaderCircleIcon, LogOutIcon } from "lucide-react";
import { unstable_rethrow } from "next/navigation";
import { useState, useTransition } from "react";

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
import { signInAsDemo, signOut } from "@/features/auth/actions";
import { SERVICE_UNAVAILABLE_MESSAGE } from "@/features/auth/auth-messages";
import { cn } from "@/lib/utils";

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

const OTHER_ROLE: Readonly<Record<AppRole, AppRole>> = { manager: "employee", employee: "manager" };
const ROLE_PILL: Readonly<Record<AppRole, string>> = { manager: "Manager", employee: "Employee" };
const DEMO_ACCOUNT_LABELS: Readonly<Record<AppRole, string>> = {
  manager: "Manager demo account",
  employee: "Employee demo account",
};
const ROLE_ICONS = {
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

/** What the menu shows about the signed-in person. Nothing else is sent to the browser. */
export type UserMenuIdentity = {
  name: string;
  email: string;
  jobTitle: string;
};

type UserMenuProps = {
  identity: UserMenuIdentity;
  /** The signed-in person's database role. Shown as a label. */
  currentRole?: AppRole;
  /**
   * Offer a one-click switch to the other demo account. Pass true only when the
   * server has demo login enabled; the action checks that again itself.
   */
  demoSwitch?: boolean;
};

type Busy = "sign-out" | "switch" | null;

/**
 * The header user menu. It shows the real signed-in identity, signs out through
 * the `signOut` Server Action, and (only when demo login is on) switches to the
 * other synthetic demo account.
 *
 * Sign out and switch run as actions, not links. The menu CLOSES as soon as one
 * is chosen. It must not stay open while the request runs: with Cache Components
 * the page you leave stays mounted but hidden, and a still-open modal menu in it
 * would keep the new page inert (`pointer-events: none` on the body). Progress is
 * shown on the trigger instead, and announced from a status region outside the
 * menu. If the action fails, the menu opens again to show why.
 */
export function UserMenu({ identity, currentRole, demoSwitch = false }: UserMenuProps) {
  const [inputMode, setInputMode] = useState<InputMode>("pointer");
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState<Busy>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const initials = initialsOf(identity.name);
  const switchTo = currentRole ? OTHER_ROLE[currentRole] : null;
  const SwitchIcon = switchTo ? ROLE_ICONS[switchTo] : null;

  function fail(message: string) {
    setProblem(message);
    setBusy(null);
    setOpen(true); // show the reason where the user just clicked
  }

  function handleSignOut() {
    if (pending) return;
    setProblem(null);
    setBusy("sign-out");
    startTransition(async () => {
      try {
        await signOut(); // redirects to /login
      } catch (error) {
        // A successful action REJECTS with Next.js's redirect error, which the
        // framework's boundary turns into the navigation. Let it through: treating
        // it as a failure would reopen the menu on every successful sign-out.
        unstable_rethrow(error);
        fail("Could not sign out. Try again.");
      }
    });
  }

  function handleSwitch(role: AppRole) {
    return () => {
      if (pending) return;
      setProblem(null);
      setBusy("switch");
      startTransition(async () => {
        try {
          const result = await signInAsDemo(role); // success redirects, so only a failure returns
          fail(result.message);
        } catch (error) {
          unstable_rethrow(error); // the redirect after a successful switch, see above
          fail(SERVICE_UNAVAILABLE_MESSAGE);
        }
      });
    };
  }

  const busyLabel = busy === "sign-out" ? "Signing out…" : busy === "switch" ? "Switching account…" : "";

  return (
    <>
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            className="max-w-56 gap-2 px-2"
            aria-label={`User menu: ${identity.name}`}
            aria-busy={busy ? true : undefined}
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
            {busy ? (
              <LoaderCircleIcon aria-hidden="true" className="animate-spin text-muted-foreground" />
            ) : (
              <ChevronDownIcon aria-hidden="true" className="text-muted-foreground" />
            )}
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
                {currentRole ? (
                  <span className="shrink-0 rounded-full bg-muted px-2 text-[11px] leading-5 font-medium text-muted-foreground">
                    {ROLE_PILL[currentRole]}
                  </span>
                ) : null}
              </div>
              <p className="mt-0.5 truncate text-[0.8125rem] leading-5 text-muted-foreground">
                {identity.jobTitle}
              </p>
              <p className="truncate text-[0.8125rem] leading-5 text-muted-foreground">
                {identity.email}
              </p>
            </div>
          </div>

          {demoSwitch && switchTo && SwitchIcon ? (
            <>
              <DropdownMenuSeparator className="-mx-2 my-2" />
              <DropdownMenuGroup>
                <DropdownMenuLabel className="px-3 pt-1 pb-1.5 text-xs font-semibold tracking-wider uppercase">
                  Switch demo account
                </DropdownMenuLabel>
                <DropdownMenuItem className={ITEM} onSelect={handleSwitch(switchTo)}>
                  <SwitchIcon aria-hidden="true" className="text-muted-foreground" />
                  {DEMO_ACCOUNT_LABELS[switchTo]}
                </DropdownMenuItem>
                <p className="px-3 pt-1.5 pb-1 text-[0.8125rem] leading-5 text-muted-foreground">
                  Demo accounts hold synthetic data only.
                </p>
              </DropdownMenuGroup>
            </>
          ) : null}

          <DropdownMenuSeparator className="-mx-2 my-2" />

          <DropdownMenuItem className={SIGN_OUT} onSelect={handleSignOut}>
            <LogOutIcon aria-hidden="true" className="text-muted-foreground" />
            Sign out
          </DropdownMenuItem>

          {/* Always in the DOM so screen readers announce a failure when it appears. */}
          <div role="status" aria-live="polite">
            {problem ? (
              <p className="flex items-start gap-2 px-3 pt-2 pb-1 text-[0.8125rem] leading-5 text-destructive">
                <CircleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                <span>{problem}</span>
              </p>
            ) : null}
          </div>
        </DropdownMenuContent>
      </DropdownMenu>
      {/* Outside the menu, so it is announced after the menu has closed. */}
      <span role="status" aria-live="polite" className="sr-only">
        {busyLabel}
      </span>
    </>
  );
}
