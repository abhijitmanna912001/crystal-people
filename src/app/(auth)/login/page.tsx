import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Sign in",
};

// Placeholder only. The sign-in UI arrives in Checkpoint 3. There is no
// form, no input and no authentication here.
export default function LoginPage() {
  return (
    <main className="flex flex-1 items-center justify-center p-6">
      <section className="w-full max-w-md rounded-xl border bg-card p-8 shadow-card">
        <h1 className="text-2xl font-semibold tracking-tight">Sign in</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          The sign-in screen arrives in Checkpoint 3. This page is a placeholder
          and does not sign anyone in.
        </p>
      </section>
    </main>
  );
}
