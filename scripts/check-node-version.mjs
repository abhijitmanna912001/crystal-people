import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// Supports exactly the shape this project declares in package.json:
// ">=MAJOR.MINOR.PATCH <MAJOR". Anything else is rejected, so a changed
// range cannot silently turn the guard into a no-op.
const RANGE = /^>=(\d+)\.(\d+)\.(\d+) <(\d+)$/;

export function parseRange(range) {
  const match = RANGE.exec(String(range).trim());
  if (!match) {
    throw new Error(
      `Cannot read engines.node "${range}". Expected the form ">=24.15.0 <25".`,
    );
  }
  const [minMajor, minMinor, minPatch, maxMajor] = match.slice(1).map(Number);
  if (maxMajor <= minMajor) {
    throw new Error(`engines.node "${range}" excludes every version.`);
  }
  return { minimum: [minMajor, minMinor, minPatch], maxMajor };
}

export function parseVersion(version) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(version).trim());
  if (!match) throw new Error(`Cannot read Node version "${version}".`);
  return match.slice(1).map(Number);
}

function compare(a, b) {
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  return 0;
}

/** Returns { ok, message } for a version against an engines.node range. */
export function checkNodeVersion(version, range) {
  const { minimum, maxMajor } = parseRange(range);
  const current = parseVersion(version);
  const shown = current.join(".");
  if (compare(current, minimum) < 0) {
    return { ok: false, message: `Node ${shown} is older than the required ${minimum.join(".")}` };
  }
  if (current[0] >= maxMajor) {
    return { ok: false, message: `Node ${shown} is not below major version ${maxMajor}` };
  }
  return { ok: true, message: `Node ${shown} satisfies ${range}` };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    const { engines } = JSON.parse(readFileSync("package.json", "utf8"));
    const result = checkNodeVersion(process.versions.node, engines?.node);
    (result.ok ? process.stdout : process.stderr).write(`${result.message}\n`);
    process.exit(result.ok ? 0 : 1);
  } catch (error) {
    process.stderr.write(
      `check-node-version: ${error instanceof Error ? error.message : "failed"}\n`,
    );
    process.exit(1);
  }
}
