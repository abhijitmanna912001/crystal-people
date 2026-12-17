import { UserIcon, UsersIcon } from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/button";

/**
 * Plain navigation links into the demo areas. They set no cookie, no state and
 * no role: the destination pages use fixed demo identities. Render this
 * outside the login <form>.
 */
export function DemoAccessLinks() {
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
      <div className="flex flex-col gap-3">
        <Button
          asChild
          variant="outline"
          size="lg"
          className="w-full border-input bg-card hover:bg-muted"
        >
          <Link href="/manager">
            <UsersIcon aria-hidden="true" />
            Continue as Manager
          </Link>
        </Button>
        <Button
          asChild
          variant="outline"
          size="lg"
          className="w-full border-input bg-card hover:bg-muted"
        >
          <Link href="/employee">
            <UserIcon aria-hidden="true" />
            Continue as Employee
          </Link>
        </Button>
      </div>
    </section>
  );
}
