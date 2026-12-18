/** Placeholder with the user menu button's footprint, so the header does not jump. */
export function UserMenuSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="h-9 w-12 animate-pulse rounded-lg bg-muted sm:w-40"
      data-testid="user-menu-skeleton"
    />
  );
}
