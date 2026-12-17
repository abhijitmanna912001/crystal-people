// Cache boundary check. Run with: npm run check:cache-boundaries
//
// Fails (exit code 1) when code introduces caching that the approved
// architecture does not allow. See scripts/cache-boundaries/policy.mjs for
// the rules and docs/folder-conventions.md for the reasoning.
//
// This is an additional safeguard, not a security boundary. Postgres RLS and
// server-side authorization remain the real protection.

import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { EXCLUDED } from "./cache-boundaries/policy.mjs";
import { checkRepository } from "./cache-boundaries/scan.mjs";

const { values } = parseArgs({
  options: {
    // Mainly for tests: scan another directory instead of this repository.
    root: { type: "string" },
  },
});

const defaultRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const root = path.resolve(values.root ?? defaultRoot);

const { filesScanned, violations } = checkRepository(root);
const errors = violations.filter((v) => v.severity === "error");
const warnings = violations.filter((v) => v.severity === "warning");

for (const v of violations) {
  console.error(
    `${v.file}:${v.line}:${v.column}  ${v.severity}  [${v.ruleId}]\n` +
      `  ${v.message}\n` +
      `  Fix: ${v.hint}\n`,
  );
}

const excludedList = EXCLUDED.map((e) => e.name ?? e.path).join(", ");

if (filesScanned === 0) {
  // Fail closed: scanning nothing must never look like success.
  console.error(`Cache boundary check scanned 0 files under ${root}. Wrong directory?`);
  process.exit(1);
}

if (errors.length > 0) {
  console.error(
    `Cache boundary check FAILED: ${errors.length} error(s), ${warnings.length} warning(s) in ${filesScanned} files scanned.\n` +
      `Excluded directories: ${excludedList}`,
  );
  process.exit(1);
}

console.log(
  `Cache boundary check passed: ${filesScanned} files scanned, ${warnings.length} warning(s).\n` +
    `Excluded directories: ${excludedList}`,
);
