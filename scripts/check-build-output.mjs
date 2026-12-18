// Build output check. Run with: npm run check:build-output   (after npm run build)
//
// Fails (exit code 1) when the production build contains synthetic review text,
// seeded email addresses, or anything that looks like a secret in the files a
// visitor can receive. See scripts/build-output/scan.mjs for the rules.
//
// A safety net, not a boundary: Postgres RLS and server-side authorization are
// the real protection.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { SCANNED_DIRECTORIES, scanBuildOutput } from "./build-output/scan.mjs";

const { values } = parseArgs({
  options: {
    // Mainly for tests: scan another directory instead of this repository.
    root: { type: "string" },
  },
});

const defaultRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const root = path.resolve(values.root ?? defaultRoot);
const { filesScanned, missing, findings } = scanBuildOutput(root);

// Fail closed: not finding the build must never look like success.
if (missing.length > 0 || filesScanned === 0) {
  console.error(
    `Build output check could not scan the build under ${root}.\n` +
      (missing.length > 0 ? `  Missing: ${missing.join(", ")}\n` : "") +
      `  Run "npm run build" first.`,
  );
  process.exit(1);
}

if (findings.length > 0) {
  for (const finding of findings) {
    console.error(`${finding.file}\n  contains ${finding.label} [${finding.ruleId}]\n`);
  }
  console.error(`Build output check FAILED: ${findings.length} finding(s) in ${filesScanned} files scanned.`);
  process.exit(1);
}

console.log(`Build output check passed: ${filesScanned} files scanned in ${SCANNED_DIRECTORIES.join(", ")}.`);
