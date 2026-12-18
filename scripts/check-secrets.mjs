// Secret and data check. Run with: npm run check:secrets
//
// Fails (exit code 1) when a file Git tracks, or would add, holds something that
// must not be committed: a credential, a private key, an environment file, saved
// browser sessions, an email address on a real-looking domain, a generated
// insight, or a names-only template with a real-looking value. See
// scripts/secrets/scan.mjs for the rules. It prints the file, the line and the
// rule, never the value.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { checkTemplates, scanRepository } from "./secrets/scan.mjs";

const { values } = parseArgs({ options: { root: { type: "string" } } });
const root = path.resolve(values.root ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."));
let result;
try {
  result = scanRepository(root);
} catch (error) {
  // Fail closed: not being able to list the files must never look like success.
  console.error(`Secret check could not list the repository's files under ${root}: ${error instanceof Error ? error.message : "unknown error"}`);
  process.exit(1);
}
const findings = [...result.findings, ...checkTemplates(root)];
if (result.filesScanned === 0) {
  console.error("Secret check scanned no files.");
  process.exit(1);
}
if (findings.length > 0) {
  for (const finding of findings) console.error(`${finding.file}${finding.line ? `:${finding.line}` : ""}\n  ${finding.label} [${finding.ruleId}]\n`);
  console.error(`Secret check FAILED: ${findings.length} finding(s) in ${result.filesScanned} files scanned.`);
  process.exit(1);
}
console.log(`Secret check passed: ${result.filesScanned} files scanned, no credentials, private keys, environment files, real-looking emails or generated insights.`);
