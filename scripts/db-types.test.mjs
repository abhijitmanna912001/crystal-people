import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { run, significantText, validateGenerated } from "./db-types.mjs";

const GOOD = "export type Database = {}\n";

function fixture(initial) {
  const dir = mkdtempSync(path.join(tmpdir(), "dbtypes-"));
  const target = path.join(dir, "database.ts");
  writeFileSync(target, initial, "utf8");
  return { dir, target };
}

test("validateGenerated rejects empty and malformed output", () => {
  assert.throws(() => validateGenerated(""), /empty/);
  assert.throws(() => validateGenerated("   \n"), /empty/);
  assert.throws(() => validateGenerated("oops"), /Database/);
  assert.doesNotThrow(() => validateGenerated(GOOD));
});

test("failed generation leaves the committed file byte-for-byte intact", () => {
  const { target } = fixture("COMMITTED");
  assert.throws(
    () =>
      run({
        target,
        generate: () => {
          throw new Error("CLI failed");
        },
      }),
    /CLI failed/,
  );
  assert.equal(readFileSync(target, "utf8"), "COMMITTED");
});

test("empty generation leaves the committed file intact", () => {
  const { target } = fixture("COMMITTED");
  assert.throws(() => run({ target, generate: () => "" }), /empty/);
  assert.equal(readFileSync(target, "utf8"), "COMMITTED");
});

test("write mode replaces the file and cleans up temp files", () => {
  const { dir, target } = fixture("OLD");
  assert.equal(run({ target, generate: () => GOOD }).status, "written");
  assert.equal(readFileSync(target, "utf8"), GOOD);
  assert.deepEqual(readdirSync(dir), ["database.ts"]);
});

test("write mode reports unchanged when identical", () => {
  const { target } = fixture(GOOD);
  assert.equal(run({ target, generate: () => GOOD }).status, "unchanged");
});

test("check mode detects drift without modifying the file", () => {
  const { target } = fixture("OLD");
  assert.equal(run({ mode: "check", target, generate: () => GOOD }).status, "drift");
  assert.equal(readFileSync(target, "utf8"), "OLD");
});

test("check mode passes when in sync", () => {
  const { target } = fixture(GOOD);
  assert.equal(run({ mode: "check", target, generate: () => GOOD }).status, "unchanged");
});

const COMPACT = 'export type Database = { "public": { Tables: { "reviews": { Row: { id: string }; Insert: { id?: string } } }; Enums: { status: "open" | "in progress" } } }\n';
const PRETTY = `export type Database = {
  "public": {
    Tables: {
      "reviews": {
        Row: { id: string };
        Insert: { id?: string }
      }
    };
    Enums: {
      status: "open" | "in progress"
    }
  }
}
`;

test("significantText ignores indentation and line breaks, not the characters of a string", () => {
  assert.equal(significantText(COMPACT), significantText(PRETTY));
  assert.notEqual(significantText('x: "in progress"'), significantText('x: "inprogress"'));
  assert.notEqual(significantText('x: "a\\"b"'), significantText('x: "ab"'));
});

test("check mode treats a formatter being present or absent as no drift", () => {
  const { target } = fixture(PRETTY);
  assert.equal(run({ mode: "check", target, generate: () => COMPACT }).status, "unchanged");
});

test("check mode still catches a real schema change, even a renamed enum value", () => {
  const { target } = fixture(PRETTY);
  const renamed = COMPACT.replace('"in progress"', '"in_progress"');
  assert.equal(run({ mode: "check", target, generate: () => renamed }).status, "drift");
  const addedColumn = COMPACT.replace("Row: { id: string }", "Row: { id: string; name: string }");
  assert.equal(run({ mode: "check", target, generate: () => addedColumn }).status, "drift");
});

test("write mode does not rewrite an up-to-date file just to change its formatting", () => {
  const { target } = fixture(PRETTY);
  assert.equal(run({ target, generate: () => COMPACT }).status, "unchanged");
  assert.equal(readFileSync(target, "utf8"), PRETTY);
});
