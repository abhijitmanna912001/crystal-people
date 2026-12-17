"use client";

import { CircleAlertIcon, UserIcon, UsersIcon } from "lucide-react";
import { useActionState } from "react";
import { useFormStatus } from "react-dom";

import { Button } from "@/components/ui/button";

import { signInAsDemoFromForm } from "./actions";

const BUTTON_CLASS = "w-full border-input bg-card hover:bg-muted";

function DemoButton({
  role,
  label,
  Icon,
}: {
  role: "manager" | "employee";
  label: string;
  Icon: typeof UserIcon;
}) {
  // Inside the form, so it knows which button was pressed while the request runs.
  const { pending, data } = useFormStatus();
  const active = pending && data?.get("role") === role;
  return (
    <Button
      type="submit"
      name="role"
      value={role}
      variant="outline"
      size="lg"
      disabled={pending}
      className={BUTTON_CLASS}
    >
      <Icon aria-hidden="true" />
      {active ? "Signing in…" : label}
    </Button>
  );
}

/**
 * One-click sign-in as a synthetic demo person. Rendered only when the server
 * has demo login enabled (see DemoAccessSection). A plain form posts to a Server
 * Action, so it works even before the page's JavaScript has loaded. The browser
 * sends only which button was pressed; the server maps that to one of two fixed
 * accounts and holds the demo password itself. Render this outside the login
 * <form>.
 */
export function DemoAccessButtons() {
  const [failure, formAction] = useActionState(signInAsDemoFromForm, null);

  return (
    <section aria-labelledby="demo-access-heading" className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <span aria-hidden="true" className="h-px flex-1 bg-border" />
        <h2
          id="demo-access-heading"
          className="text-xs font-medium tracking-wide text-muted-foreground uppercase"
        >
          Or explore the demo
        </h2>
        <span aria-hidden="true" className="h-px flex-1 bg-border" />
      </div>
      <form action={formAction} className="flex flex-col gap-3">
        <DemoButton role="manager" label="Continue as Manager" Icon={UsersIcon} />
        <DemoButton role="employee" label="Continue as Employee" Icon={UserIcon} />
      </form>
      {/* Always in the DOM so screen readers announce the text when it appears. */}
      <div role="status" aria-live="polite">
        {failure ? (
          <p className="flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2.5 text-sm text-destructive">
            <CircleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <span>{failure.message}</span>
          </p>
        ) : null}
      </div>
    </section>
  );
}
