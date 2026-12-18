import path from "node:path";
import { ACCOUNTS } from "../../e2e/support/accounts";

export { ACCOUNTS, DEMO_PASSWORD, employeeId } from "../../e2e/support/accounts";
export type { AccountKey } from "../../e2e/support/accounts";

const DIR = path.join(process.cwd(), "playwright", ".auth-ai");
/** Where e2e-ai/auth.setup.ts stores each account's signed-in browser state (git-ignored, separate from the main suite's). */
export function storagePath(account: keyof typeof ACCOUNTS): string {
  return path.join(DIR, `${account}.json`);
}
