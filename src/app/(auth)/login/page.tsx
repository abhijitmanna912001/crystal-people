import type { Metadata } from "next";

import { SampleDataBanner } from "@/components/layout/sample-data-banner";
import { BrandMark } from "@/features/auth/brand-mark";
import { DemoAccessLinks } from "@/features/auth/demo-access-links";
import { LoginForm } from "@/features/auth/login-form";

export const metadata: Metadata = {
  title: "Sign in",
};

// UI only. The form validates input and explains that real authentication is
// not built yet; it never sends or stores credentials. Synchronous on purpose:
// no cookies, headers or params, so the page stays part of the static shell.
export default function LoginPage() {
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <SampleDataBanner />
      <main className="grid flex-1 lg:grid-cols-2">
        {/* Brand panel: large screens only. Below lg the brand sits in the card. */}
        <div className="hidden flex-col justify-between bg-foreground p-12 text-background lg:flex">
          <BrandMark tone="inverse" />
          <div className="max-w-md">
            <p className="text-3xl font-semibold tracking-tight">
              Lightweight employee performance management.
            </p>
            <p className="mt-4 text-sm text-background/80">
              Clear goals, honest feedback and a shared view of how the team is doing.
            </p>
          </div>
          <p className="text-xs text-background/70">Internal tool</p>
        </div>

        <div className="flex items-center justify-center p-4 sm:p-8">
          <section
            aria-labelledby="login-heading"
            className="flex w-full max-w-md flex-col gap-6 rounded-xl border bg-card p-6 shadow-card sm:p-8"
          >
            <BrandMark className="lg:hidden" />
            <div>
              <h1
                id="login-heading"
                className="text-2xl font-semibold tracking-tight"
              >
                Welcome back
              </h1>
              <p className="mt-2 text-sm text-muted-foreground">
                Sign in to continue to Crystal People.
              </p>
              <p className="mt-3 rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">
                This is a demo. The form does not sign anyone in.
              </p>
            </div>
            <LoginForm />
            <DemoAccessLinks />
          </section>
        </div>
      </main>
    </div>
  );
}
