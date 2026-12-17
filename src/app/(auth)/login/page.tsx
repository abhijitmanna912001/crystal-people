import type { Metadata } from "next";
import { Suspense } from "react";

import { SampleDataBanner } from "@/components/layout/sample-data-banner";
import { BrandMark } from "@/features/auth/brand-mark";
import { DemoAccessSection } from "@/features/auth/demo-access-section";
import { LoginForm } from "@/features/auth/login-form";
import { SignedInGate } from "@/features/auth/signed-in-gate";

export const metadata: Metadata = {
  title: "Sign in",
};

// The form signs in through a Server Action (see features/auth/actions.ts).
// Synchronous on purpose: the page reads no cookies, headers or params itself,
// so it stays part of the static shell. The two parts that depend on the
// request stream in behind <Suspense>:
//   - SignedInGate: sends an already signed-in user to their own area, or says
//     so when their account has no employee record (no redirect, so no loop);
//   - DemoAccessSection: the demo buttons, shown only when the server has
//     DEMO_LOGIN_ENABLED=true.
export default function LoginPage() {
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <SampleDataBanner />
      <main className="grid flex-1 lg:grid-cols-2">
        {/* Brand panel: large screens only. Below lg the brand sits in the card. */}
        {/* Equal 1fr rows above and below the middle row, so the text group is
            centred in the whole panel, not in the space left between the logo
            and the footer (which have different heights). */}
        <div className="hidden grid-rows-[1fr_auto_1fr] bg-foreground p-12 text-background lg:grid xl:p-16 2xl:px-24">
          <BrandMark tone="inverse" className="self-start" />
          <div className="w-full max-w-[34rem] 2xl:max-w-[36rem]">
            <p className="text-3xl leading-tight font-semibold tracking-tight text-balance xl:text-4xl 2xl:text-[2.75rem]">
              Lightweight employee performance management.
            </p>
            <p className="mt-5 max-w-[30rem] text-base leading-relaxed text-balance text-background/80 2xl:mt-6 2xl:text-lg">
              Clear goals, honest feedback and a shared view of how the team is doing.
            </p>
          </div>
          <p className="self-end text-xs text-background/70">Internal tool</p>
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
                This is a demo environment. It only holds synthetic data.
              </p>
            </div>
            <Suspense fallback={null}>
              <SignedInGate />
            </Suspense>
            <LoginForm />
            <Suspense fallback={null}>
              <DemoAccessSection />
            </Suspense>
          </section>
        </div>
      </main>
    </div>
  );
}
