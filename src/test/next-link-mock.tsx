import type { MouseEvent, ReactNode } from "react";

type LinkProps = {
  href: string;
  children: ReactNode;
  onClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
  /** Accepted and dropped, so it does not reach the DOM as an attribute. */
  prefetch?: boolean;
};

/**
 * Test stand-in for next/link. It renders a plain anchor, so `href` stays
 * assertable, and it cancels the browser's default navigation. Without that,
 * clicking a link in jsdom logs "Not implemented: navigation to another
 * Document". The caller's onClick still runs first.
 *
 * Use it with:
 *   vi.mock("next/link", () => import("@/test/next-link-mock"));
 */
export default function Link({ href, children, onClick, prefetch, ...rest }: LinkProps) {
  void prefetch;
  return (
    <a
      href={href}
      onClick={(event) => {
        onClick?.(event);
        event.preventDefault();
      }}
      {...rest}
    >
      {children}
    </a>
  );
}
