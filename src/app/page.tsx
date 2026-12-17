// Phase 0 placeholder. It exists to prove that fonts and design tokens load.
// It is a Server Component with no data access, so it prerenders as static.
// The real home route (role-based redirect) arrives in Phase 2.
export default function Home() {
  return (
    <main className="flex flex-1 items-center justify-center p-6">
      <section className="w-full max-w-md rounded-xl border bg-card p-8 shadow-card">
        <h1 className="text-2xl font-semibold tracking-tight">Crystal People</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Foundation scaffold. Design tokens and Inter font preview.
        </p>

        <div className="mt-6 flex flex-wrap items-center gap-3">
          {/* Styled like a button but not interactive: no behaviour yet. */}
          <span className="inline-flex h-10 items-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground">
            Primary
          </span>
          <span className="inline-flex items-center rounded-full bg-success px-3 py-1 text-xs font-medium text-success-foreground">
            On track
          </span>
          <span className="text-sm text-muted-foreground">
            Score <span className="font-semibold tabular-nums text-foreground">4.2</span>
            <span className="tabular-nums"> / 5</span>
          </span>
        </div>
      </section>
    </main>
  );
}
