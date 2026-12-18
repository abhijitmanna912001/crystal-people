import { Component, type ReactNode } from "react";

import { RedirectType, redirect } from "next/navigation";

/**
 * What a Server Action that redirects looks like to its caller: Next.js
 * REJECTS the action's promise with its own redirect error, and the framework's
 * RedirectBoundary turns that into the navigation. These helpers reproduce both
 * halves so a test can prove the UI lets the redirect through.
 */

/** A genuine Next.js redirect error, built by Next.js itself. */
export function makeRedirectError(path = "/manager"): unknown {
  try {
    redirect(path, RedirectType.push);
  } catch (error) {
    return error;
  }
  throw new Error("redirect() did not throw");
}

/** Stands in for Next's RedirectBoundary: records an error that reaches it. */
export class RedirectCatcher extends Component<
  { onCaught: (error: unknown) => void; children: ReactNode },
  { caught: boolean }
> {
  state = { caught: false };
  static getDerivedStateFromError() {
    return { caught: true };
  }
  componentDidCatch(error: unknown) {
    this.props.onCaught(error);
  }
  render() {
    return this.state.caught ? <p>navigating</p> : this.props.children;
  }
}
