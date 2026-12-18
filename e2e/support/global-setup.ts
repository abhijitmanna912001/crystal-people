import { assertAccountBaseline, removeTemporaryAccounts, restoreReviewBaseline, seededReviewCount } from "./db";

/**
 * Runs once before the suite. Removes whatever an earlier, interrupted run left
 * behind (reviews that are not seeded, temporary logins and their links), then
 * refuses to start unless the seed is intact.
 */
export default function globalSetup(): void {
  removeTemporaryAccounts();
  restoreReviewBaseline();
  const n = seededReviewCount();
  if (n !== 164) {
    throw new Error(`Expected the 164 seeded reviews, found ${n}. Run \`npm run db:reset\` first.`);
  }
  assertAccountBaseline();
}
