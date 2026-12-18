#!/usr/bin/env node
/**
 * Atomic database type generation.
 *
 *   node scripts/db-types.mjs          # regenerate src/types/database.ts
 *   node scripts/db-types.mjs --check  # fail if committed file is stale
 *
 * "Stale" means the schema differs. Indentation and line breaks do not count
 * (see `significantText`), so a formatter being present or absent can not turn
 * the check red, and an up-to-date file is never rewritten just to reformat it.
 *
 * Types are generated into memory, validated, written to a temporary file
 * beside the target and renamed over it. A failed or empty generation can
 * therefore never truncate the committed file. `--check` never writes to it.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const TARGET = path.join(ROOT, "src/types/database.ts");

export function generateTypes() {
  return execFileSync("npx", ["supabase", "gen", "types", "typescript", "--local"], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, SUPABASE_NO_UPDATE_NOTIFIER: "1", DO_NOT_TRACK: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
}

export function validateGenerated(text) {
  if (typeof text !== "string" || text.trim().length === 0) {
    throw new Error("generated types are empty");
  }
  if (!text.includes("export type Database")) {
    throw new Error("generated output does not declare `export type Database`");
  }
}

/**
 * The text with every run of whitespace OUTSIDE string literals removed.
 *
 * The CLI only formats its output when a formatter happens to be available
 * ("Generated TypeScript is unformatted. Format it with: npx ..."), so the same
 * schema can come out with different indentation on different machines. The
 * check must not depend on that: it compares this form, in which indentation
 * and line breaks do not count but every character of every string (table,
 * column and enum names) still does.
 */
export function significantText(text) {
  let out = "";
  let inString = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      out += ch;
      if (ch === "\\") {
        out += text[i + 1] ?? "";
        i += 1;
      } else if (ch === '"') {
        inString = false;
      }
    } else if (ch === '"') {
      inString = true;
      out += ch;
    } else if (!/\s/.test(ch)) {
      out += ch;
    }
  }
  return out;
}

/**
 * @param {{ mode?: "write" | "check", target?: string, generate?: () => string }} [options]
 * @returns {{ status: "written" | "unchanged" | "drift" }}
 */
export function run({ mode = "write", target = TARGET, generate = generateTypes } = {}) {
  const generated = generate();
  validateGenerated(generated);

  let current = null;
  try {
    current = readFileSync(target, "utf8");
  } catch {
    current = null;
  }
  const same = current !== null && significantText(current) === significantText(generated);

  if (mode === "check") return { status: same ? "unchanged" : "drift" };
  if (same) return { status: "unchanged" };

  const dir = mkdtempSync(path.join(path.dirname(target), ".db-types-"));
  const tmp = path.join(dir, "database.ts");
  try {
    writeFileSync(tmp, generated, "utf8");
    renameSync(tmp, target);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return { status: "written" };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const mode = process.argv.includes("--check") ? "check" : "write";
  try {
    const { status } = run({ mode });
    if (status === "drift") {
      process.stderr.write(
        "src/types/database.ts is out of date. Run `npm run db:types` and commit the result.\n",
      );
      process.exit(1);
    }
    process.stdout.write(`database types: ${status}\n`);
  } catch (error) {
    process.stderr.write(
      `db-types: ${error instanceof Error ? error.message : "failed"} (committed file untouched)\n`,
    );
    process.exit(1);
  }
}
