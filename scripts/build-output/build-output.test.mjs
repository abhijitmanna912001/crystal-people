// Tests for the build output check. Run with: npm run test:scripts
// Node's built-in test runner: no dependency, no Vitest configuration.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { RULES, SCANNED_DIRECTORIES, scanBuildOutput } from "./scan.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(here, "..", "check-build-output.mjs");

// One probe per rule. Values are fake and built at run time so this file holds no real-looking secret.
const probes = {
  "synthetic-feedback-text": "x This is placeholder text for the synthetic demo. y",
  "example-email": "contact amara.okafor@example.com now",
  "supabase-secret-key": `k=sb_secret_${"a".repeat(24)}`,
  "supabase-publishable-key": `k=sb_publishable_${"b".repeat(24)}`,
  jwt: `t=${["eyJ" + "a".repeat(12), "eyJ" + "b".repeat(12), "c".repeat(12)].join(".")}`,
  "service-role": '{"role":"service_role"}',
  "openai-key": `k=sk-proj-${"c".repeat(30)}`,
  "provider-setting": "const key = process.env.OPENAI_API_KEY",
  "service-only-function": "supabase.rpc('start_ai_generation', {})",
  "hidden-insight-column": "select=id,approved_by",
  "demo-password": "pw=crystal-demo-2026",
};

let root;

/** Writes a file under a fake build tree. */
function write(relative, content) {
  const full = path.join(root, relative);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

/** A build with one clean file in each scanned directory. */
function cleanBuild() {
  write(".next/static/chunks/app.js", "console.log('hello');");
  write(".next/server/app/login.html", "<html><body>Sign in</body></html>");
}

const cli = () => spawnSync(process.execPath, [CLI, "--root", root], { encoding: "utf8" });

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "build-output-"));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe("scanBuildOutput", () => {
  test("finds nothing in a clean build, and counts the files", () => {
    cleanBuild();
    const result = scanBuildOutput(root);
    assert.deepEqual(result.findings, []);
    assert.deepEqual(result.missing, []);
    assert.equal(result.filesScanned, 2);
  });

  for (const rule of RULES) {
    test(`flags ${rule.id} in a client bundle`, () => {
      cleanBuild();
      write(".next/static/chunks/bad.js", probes[rule.id]);
      const { findings } = scanBuildOutput(root);
      assert.deepEqual(findings.map((f) => f.ruleId), [rule.id]);
      assert.equal(findings[0].file, path.join(".next", "static", "chunks", "bad.js"));
    });

    test(`flags ${rule.id} in a prerendered page`, () => {
      cleanBuild();
      write(".next/server/app/manager.rsc", probes[rule.id]);
      assert.deepEqual(scanBuildOutput(root).findings.map((f) => f.ruleId), [rule.id]);
    });
  }

  test("the OpenAI key rule recognises every key shape and ignores ordinary words ending in sk", () => {
    const rule = RULES.find((r) => r.id === "openai-key");
    const hits = [`sk-proj-${"a".repeat(30)}`, `sk-svcacct-${"a".repeat(30)}`, `sk-admin-${"a".repeat(30)}`, `sk-${"A1".repeat(20)}`, `Bearer sk-proj-${"x_-".repeat(10)}`];
    for (const text of hits) assert.ok(rule.pattern.test(text), text.slice(0, 14));
    const misses = [
      "className=\"task-list-container-with-a-long-name-here\"",
      "risk-assessment-for-the-quarterly-summary-report",
      "disk-usage-indicator-component-wrapper",
      "sk-short",
      "ask-me-anything-about-everything-you-want",
    ];
    for (const text of misses) assert.ok(!rule.pattern.test(text), text.slice(0, 20));
  });
  test("the provider-setting rule recognises the three names and nothing broader", () => {
    const rule = RULES.find((r) => r.id === "provider-setting");
    for (const name of ["OPENAI_API_KEY", "OPENAI_MODEL", "OPENAI_BASE_URL"]) assert.ok(rule.pattern.test(`x ${name} y`), name);
    assert.ok(!rule.pattern.test("an OpenAI-powered insight"));
    assert.ok(!rule.pattern.test("OPENAI"));
  });
  test("has a probe for every rule (so a new rule cannot go untested)", () => {
    assert.deepEqual(Object.keys(probes).sort(), RULES.map((r) => r.id).sort());
  });

  test("does not scan server code, where the demo-login emails legitimately live", () => {
    cleanBuild();
    write(".next/server/chunks/demo-login.js", "marcus.hale@example.com amara.okafor@example.com service_role");
    assert.deepEqual(scanBuildOutput(root).findings, []);
  });

  test("scans nested directories", () => {
    cleanBuild();
    write(".next/server/app/manager/employees/x/page.segments/_tree.segment.rsc", probes["example-email"]);
    assert.equal(scanBuildOutput(root).findings.length, 1);
  });

  test("reports every file and rule, not just the first", () => {
    cleanBuild();
    write(".next/static/a.js", probes["example-email"]);
    write(".next/static/b.js", `${probes.jwt} ${probes["service-role"]}`);
    assert.equal(scanBuildOutput(root).findings.length, 3);
  });

  test("does not follow symbolic links out of the build", () => {
    cleanBuild();
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "outside-"));
    fs.writeFileSync(path.join(outside, "secret.txt"), probes["example-email"]);
    fs.symlinkSync(outside, path.join(root, ".next/static/link"));
    try {
      assert.deepEqual(scanBuildOutput(root).findings, []);
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });

  test("reports a missing build directory as missing", () => {
    write(".next/static/app.js", "ok");
    assert.deepEqual(scanBuildOutput(root).missing, [".next/server/app"]);
  });

  test("scans the two directories visitors can reach", () => {
    assert.deepEqual(SCANNED_DIRECTORIES, [".next/static", ".next/server/app"]);
  });
});

describe("check-build-output command", () => {
  test("exits 0 for a clean build", () => {
    cleanBuild();
    const result = cli();
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /passed: 2 files scanned/);
  });

  test("exits 1 and names the file and the rule for a finding", () => {
    cleanBuild();
    write(".next/static/bad.js", probes["example-email"]);
    const result = cli();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /bad\.js/);
    assert.match(result.stderr, /\[example-email\]/);
    assert.match(result.stderr, /FAILED: 1 finding/);
  });

  test("never prints the value it found", () => {
    cleanBuild();
    const secret = `sb_secret_${"z".repeat(30)}`;
    write(".next/static/bad.js", `k=${secret}`);
    const result = cli();
    assert.equal(result.status, 1);
    assert.ok(!result.stderr.includes(secret) && !result.stdout.includes(secret));
    assert.ok(!result.stderr.includes("zzzzzzzz"));
  });

  test("fails closed when there is no build", () => {
    const result = cli();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /npm run build/);
  });

  test("fails closed when only one of the directories exists", () => {
    write(".next/static/app.js", "ok");
    assert.equal(cli().status, 1);
  });

  test("fails closed when the directories exist but hold no files", () => {
    fs.mkdirSync(path.join(root, ".next/static"), { recursive: true });
    fs.mkdirSync(path.join(root, ".next/server/app"), { recursive: true });
    assert.equal(cli().status, 1);
  });
});
