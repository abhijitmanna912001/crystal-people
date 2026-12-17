import { expect, test as base, type BrowserContext } from "@playwright/test";

/**
 * Shared test fixture. Import `test` and `expect` from here instead of from
 * "@playwright/test" in every spec.
 *
 * Every test is automatically failed if the browser reports an unexpected
 * error. That catches hydration errors, broken scripts, missing assets and
 * server failures that a visibility assertion alone would miss.
 *
 * ## Policy
 *
 * Always a failure (cannot be allowed):
 *  - uncaught page exceptions
 *  - same-origin HTTP 5xx responses
 *  - same-origin network failures, except cancelled requests (see below)
 *  - any `console.error` that is not just the browser echoing a failed
 *    same-origin request (those are already covered by the checks above)
 *
 * Failure unless the test declares it (4xx only):
 *  - same-origin HTTP 4xx responses, e.g. an intentional 404 or 403.
 *    Declare them with `expectHttpError({ status, url })`. The declaration is
 *    also an assertion: if the response never happens, the test fails. So an
 *    allowance can never go stale and silently hide a real error.
 *
 * Ignored:
 *  - `net::ERR_ABORTED`. The browser cancels in-flight prefetch and data
 *    requests whenever a navigation happens (client navigation, reload, hard
 *    navigation after sign-out). That is normal, not an application error.
 *
 * 5xx cannot be declared on purpose: server failures must always surface.
 */

export type ExpectedHttpError = {
  /** Exact status. Must be a 4xx. */
  status: number;
  /** A string matches the request path exactly (query ignored). A RegExp is
   *  tested against path + query. */
  url: string | RegExp;
};

type Expectation = ExpectedHttpError & { hits: number };

export type BrowserErrorMonitor = {
  /** Declare a 4xx response this test deliberately provokes. */
  expectHttpError: (expected: ExpectedHttpError) => void;
  /**
   * Tolerate (but do not require) a 404 for a router SEGMENT PREFETCH of the
   * given path. Right after a Server Action redirects (sign out, switching
   * account) the Next.js client router can prefetch the destination with the
   * segment key of the page it is leaving. Next answers 404 for a segment it
   * does not have, and the router carries on with the normal navigation. It
   * happens on some runs and not others, so it can not be declared with
   * `expectHttpError` (which fails when the response does not occur). Only
   * requests that carry the `next-router-segment-prefetch` header qualify.
   */
  tolerateSegmentPrefetchMiss: (path: string) => void;
  /** Unexpected errors seen so far plus declared responses that never came. */
  problems: () => string[];
};

/**
 * Watches every page in a browser context. The `test` fixture below applies it
 * to the default context. Tests that open extra contexts (for example several
 * users at once) should call this for each one and assert `problems()` is
 * empty at the end.
 */
export function monitorBrowserErrors(
  context: BrowserContext,
  origin: string,
): BrowserErrorMonitor {
  const unexpected: string[] = [];
  const expectations: Expectation[] = [];
  const toleratedSegmentMisses: string[] = [];

  const isOurOrigin = (url: string) => {
    try {
      return new URL(url).origin === origin;
    } catch {
      return false;
    }
  };

  const urlMatches = (expected: string | RegExp, url: string) => {
    const { pathname, search } = new URL(url);
    return typeof expected === "string"
      ? pathname === expected
      : expected.test(pathname + search);
  };

  context.on("weberror", (webError) => {
    unexpected.push(`Uncaught exception: ${webError.error().message}`);
  });

  context.on("console", (message) => {
    if (message.type() !== "error") return;

    // Chromium logs "Failed to load resource: ..." for every failed request.
    // For our own origin the response / requestfailed handlers below already
    // report (or deliberately allow) the same event, so skip the duplicate.
    const isResourceEcho =
      message.text().startsWith("Failed to load resource:") &&
      isOurOrigin(message.location().url);
    if (isResourceEcho) return;

    unexpected.push(`Console error: ${message.text()}`);
  });

  context.on("response", (response) => {
    const status = response.status();
    if (status < 400 || !isOurOrigin(response.url())) return;

    const declared = expectations.find(
      (e) => e.status === status && urlMatches(e.url, response.url()),
    );
    if (declared) {
      declared.hits += 1;
      return;
    }
    if (
      status === 404 &&
      response.request().headers()["next-router-segment-prefetch"] !== undefined &&
      toleratedSegmentMisses.includes(new URL(response.url()).pathname)
    ) {
      return;
    }
    unexpected.push(
      `HTTP ${status}: ${response.request().method()} ${response.url()}`,
    );
  });

  context.on("requestfailed", (request) => {
    if (!isOurOrigin(request.url())) return;

    const reason = request.failure()?.errorText ?? "unknown";
    if (reason === "net::ERR_ABORTED") return; // cancelled by navigation

    unexpected.push(`Request failed: ${request.url()} (${reason})`);
  });

  return {
    tolerateSegmentPrefetchMiss(path) {
      toleratedSegmentMisses.push(path);
    },
    expectHttpError(expected) {
      if (expected.status < 400 || expected.status > 499) {
        throw new Error(
          `expectHttpError only allows 4xx statuses, got ${expected.status}. ` +
            "Server errors (5xx) can never be declared as expected.",
        );
      }
      expectations.push({ ...expected, hits: 0 });
    },
    problems() {
      const unmet = expectations
        .filter((e) => e.hits === 0)
        .map((e) => `Expected HTTP ${e.status} for ${String(e.url)} but it never happened`);
      return [...unexpected, ...unmet];
    },
  };
}

type Fixtures = {
  browserErrorMonitor: BrowserErrorMonitor;
  /** Declare a 4xx response this test deliberately provokes. */
  expectHttpError: BrowserErrorMonitor["expectHttpError"];
};

export const test = base.extend<Fixtures>({
  browserErrorMonitor: [
    // Playwright names this callback parameter `use` in its docs. It is
    // called `provide` here because eslint-plugin-react-hooks mistakes any
    // function named `use` for React's `use()` hook. The name is ours to pick.
    async ({ context, baseURL }, provide) => {
      if (!baseURL) {
        throw new Error("baseURL must be set in playwright.config.ts");
      }
      const monitor = monitorBrowserErrors(context, new URL(baseURL).origin);

      await provide(monitor);

      // Runs after the test body, so every test is checked automatically.
      expect(monitor.problems(), "unexpected browser errors").toEqual([]);
    },
    { auto: true },
  ],

  expectHttpError: async ({ browserErrorMonitor }, provide) => {
    await provide(browserErrorMonitor.expectHttpError);
  },
});

export { expect };
