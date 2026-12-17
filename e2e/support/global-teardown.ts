import { assertAccountBaseline, removeTemporaryAccounts, restoreReviewBaseline, seededReviewCount } from "./db";

/**
 * Runs once after the suite, whether it passed or failed (Playwright runs it
 * either way). Each spec that creates temporary data removes it in its own
 * hooks; this is the backstop for a spec that crashed or was killed half way.
 * It then verifies that the persistent baseline is exactly as the seed left it,
 * so a leak fails the run instead of poisoning the next one.
 */
export default function globalTeardown(): void {
  removeTemporaryAccounts();
  restoreReviewBaseline();
  const n = seededReviewCount();
  if (n !== 164) throw new Error(`After the run the seed has ${n} reviews, expected 164.`);
  assertAccountBaseline();
}
