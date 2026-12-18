/**
 * Placeholder shown while a page waits for the session check. It is announced
 * once as "Loading" and the grey blocks are hidden from assistive technology.
 */
export function PageSkeleton({ showHeader = true }: { showHeader?: boolean } = {}) {
  return (
    <div role="status" aria-busy="true" aria-live="polite" className="flex flex-col gap-6">
      <span className="sr-only">Loading…</span>
      {showHeader ? (
        <div aria-hidden="true" className="flex flex-col gap-3">
          <div className="h-8 w-48 animate-pulse rounded-lg bg-muted" />
          <div className="h-4 w-72 max-w-full animate-pulse rounded-lg bg-muted" />
        </div>
      ) : null}
      <div aria-hidden="true" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((key) => (
          <div key={key} className="h-24 animate-pulse rounded-xl bg-muted" />
        ))}
      </div>
      <div aria-hidden="true" className="h-64 animate-pulse rounded-xl bg-muted" />
    </div>
  );
}
