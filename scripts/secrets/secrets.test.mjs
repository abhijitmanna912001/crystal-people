// Tests for the secret and data check. Run with: npm run test:scripts
// Every "secret" here is built at run time from pieces, so this file holds nothing a scanner would flag.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { CONTENT_RULES, FORBIDDEN_PATHS, checkTemplates, scanRepository } from "./scan.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(here, "..", "check-secrets.mjs");
const rand = (n, ch = "a") => ch.repeat(n);
const probes = {
  "openai-key": `k=sk-${"proj"}-${rand(30, "c")}`,
  "supabase-secret-key": `k=sb_${"secret"}_${rand(30, "d")}`,
  jwt: `t=${["eyJ" + rand(16), "eyJ" + rand(16, "b"), rand(14, "c")].join(".")}`,
  "private-key-block": `-----BEGIN ${"PRIVATE"} KEY-----`,
  "github-token": `t=ghp_${rand(36, "e")}`,
  "aws-access-key": `k=AKIA${rand(16, "Q")}`,
  "database-url-with-password": `u=postgresql://admin:${rand(12, "x")}@db.${"example-host"}.io:5432/app`,
};
let root;
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
function write(relative, content = "x\n") {
  const full = path.join(root, relative);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}
const cli = () => spawnSync(process.execPath, [CLI, "--root", root], { encoding: "utf8" });
const ids = (result) => result.findings.map((f) => f.ruleId).sort();

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "secret-check-"));
  git("init", "-q");
  write(".gitignore", ".env.local\nignored/\n");
  write("README.md", "Contact someone@example.com\n");
  write(".env.example", "NEXT_PUBLIC_SUPABASE_URL=\nNEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=\nDEMO_LOGIN_ENABLED=\nDEMO_PASSWORD=\n");
  write("supabase/functions/.env.example", "OPENAI_API_KEY=test-key-not-real\nOPENAI_MODEL=test-model-not-real\nOPENAI_BASE_URL=http://host.docker.internal:54399\n");
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe("scanRepository", () => {
  test("a clean repository has no findings, and the files are counted", () => {
    const result = scanRepository(root);
    assert.deepEqual(result.findings, []);
    assert.ok(result.filesScanned >= 3);
  });
  for (const rule of CONTENT_RULES) {
    test(`flags ${rule.id}, with the file and line but never the value`, () => {
      write("src/a.ts", `line one\n${probes[rule.id]}\n`);
      const result = scanRepository(root);
      const finding = result.findings.find((f) => f.ruleId === rule.id);
      assert.ok(finding, rule.id);
      assert.equal(finding.file, "src/a.ts");
      assert.equal(finding.line, 2);
      assert.ok(!JSON.stringify(finding).includes(probes[rule.id].slice(5)));
    });
  }
  test("has a probe for every content rule (a new rule can not go untested)", () => {
    for (const rule of CONTENT_RULES) assert.ok(probes[rule.id], rule.id);
  });
  test("ignores a credential that says it is a test value", () => {
    write("src/a.test.ts", `k="sb_${"secret"}_testvalue_not_a_real_key_at_all"\nk2="sk-${"test"}-not-a-real-key-${rand(30)}"\n`);
    assert.deepEqual(scanRepository(root).findings, []);
  });
  test("ignores localhost database URLs and the CLI's own defaults", () => {
    write("scripts/a.mjs", 'const url = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";\n');
    assert.deepEqual(scanRepository(root).findings, []);
  });
  test("scans files Git would add, not only the ones already tracked", () => {
    write("src/untracked.ts", `${probes.jwt}\n`);
    assert.ok(scanRepository(root).findings.some((f) => f.file === "src/untracked.ts"));
  });
  test("does not scan ignored files (they are not committed)", () => {
    write("ignored/secret.txt", `${probes["openai-key"]}\n`);
    assert.deepEqual(scanRepository(root).findings, []);
  });
  test("reports every finding, not just the first", () => {
    write("src/a.ts", `${probes.jwt}\n${probes["openai-key"]}\n`);
    write("src/b.ts", `${probes["github-token"]}\n`);
    assert.equal(scanRepository(root).findings.length, 3);
  });
});

describe("paths that must not be committed", () => {
  for (const [file, rule] of [
    [".env", "env-file"],
    [".env.local", "env-file"],
    [".env.production", "env-file"],
    ["supabase/functions/.env", "env-file"],
    ["supabase/signing_keys.json", "signing-key"],
    ["certs/server.pem", "private-key-file"],
    ["playwright/.auth/manager.json", "browser-session"],
    ["playwright/.auth-ai/employee.json", "browser-session"],
    ["test-results-ai/next-server.log", "test-output"],
    ["playwright-report/index.html", "test-output"],
  ]) {
    test(`${file} is ${rule}`, () => {
      assert.ok(FORBIDDEN_PATHS.find((p) => p.id === rule).test(file));
    });
  }
  test("a forced-added environment file is reported", () => {
    write(".env.local", "SECRET=1\n");
    git("add", "-f", ".env.local");
    assert.ok(scanRepository(root).findings.some((f) => f.ruleId === "env-file" && f.file === ".env.local"));
  });
  test("the two names-only templates are allowed", () => {
    assert.deepEqual(scanRepository(root).findings.filter((f) => f.ruleId === "env-file"), []);
  });
});

describe("data that must not be committed", () => {
  test("an email address on a real-looking domain", () => {
    write("docs/a.md", `ask jane.doe@${"acme-corp"}.com\n`);
    assert.deepEqual(ids(scanRepository(root)), ["real-looking-email"]);
  });
  test("example, reserved and noreply addresses are fine; so are URL passwords for localhost", () => {
    write("docs/a.md", "a@example.com b@x.example.org c@host.invalid d@users.noreply.github.com postgres://u:p@localhost/x\n");
    assert.deepEqual(scanRepository(root).findings, []);
  });
  test("a data file shaped like a generated insight", () => {
    write("data/insight.json", JSON.stringify({ summary: "s", improvementAreas: [], nextMonthGoals: [] }));
    assert.deepEqual(ids(scanRepository(root)), ["generated-insight"]);
  });
  test("source files that DEFINE the insight shape are not data files", () => {
    write("src/schema.ts", "const a = { improvementAreas: [], nextMonthGoals: [] };\n");
    assert.deepEqual(scanRepository(root).findings, []);
  });
  test("a seed that inserts an insight", () => {
    write("supabase/seed.sql", "insert into public.ai_insights (id) values ('x');\n");
    assert.deepEqual(ids(scanRepository(root)), ["seeded-insight"]);
  });
  test("a seed with people and reviews only", () => {
    write("supabase/seed.sql", "insert into public.performance_reviews (id) values ('x');\n");
    assert.deepEqual(scanRepository(root).findings, []);
  });
});

describe("checkTemplates", () => {
  test("accepts the two templates as they are", () => {
    assert.deepEqual(checkTemplates(root), []);
  });
  test("rejects a value in .env.example", () => {
    write(".env.example", "NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321\n");
    assert.deepEqual(checkTemplates(root).map((f) => f.ruleId), ["template-value"]);
  });
  test("rejects a real-looking key in the function template", () => {
    write("supabase/functions/.env.example", `OPENAI_API_KEY=sk-${"proj"}-${rand(30)}\n`);
    assert.deepEqual(checkTemplates(root).map((f) => f.ruleId), ["template-value"]);
  });
  test("rejects a variable the template does not document", () => {
    write(".env.example", "SUPABASE_SERVICE_ROLE_KEY=\n");
    assert.deepEqual(checkTemplates(root).map((f) => f.ruleId), ["template-unknown-variable"]);
  });
  test("a missing template is a finding", () => {
    fs.rmSync(path.join(root, ".env.example"));
    assert.deepEqual(checkTemplates(root).map((f) => f.ruleId), ["template-missing"]);
  });
});

describe("check-secrets command", () => {
  test("exits 0 and says how many files it scanned", () => {
    const result = cli();
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Secret check passed: \d+ files scanned/);
  });
  test("exits 1, names the file, line and rule, and never prints the value", () => {
    write("src/a.ts", `\n${probes["openai-key"]}\n`);
    const result = cli();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /src\/a\.ts:2/);
    assert.match(result.stderr, /\[openai-key\]/);
    assert.ok(!result.stderr.includes(rand(30, "c")));
  });
  test("fails closed outside a Git repository", () => {
    const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), "no-git-"));
    try {
      const result = spawnSync(process.execPath, [CLI, "--root", elsewhere], { encoding: "utf8", env: { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(elsewhere) } });
      assert.equal(result.status, 1);
      assert.match(result.stderr, /could not list/);
    } finally {
      fs.rmSync(elsewhere, { recursive: true, force: true });
    }
  });
  test("this repository passes", () => {
    const result = spawnSync(process.execPath, [CLI], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
  });
});
