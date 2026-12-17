// Tests for the cache boundary check. Run with: npm run test:scripts
// Uses Node's built-in test runner, so it needs no dependency and does not
// touch the Vitest configuration.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { analyzeSource } from "./analyze.mjs";
import { defaultPolicy } from "./policy.mjs";
import { checkRepository } from "./scan.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_DIR = path.join(here, "__fixtures__");
const CLI = path.join(here, "..", "check-cache-boundaries.mjs");

// "strict" is the real, approved policy. "open" is a test-only policy that
// approves two locations, so we can prove the deeper rules still protect them.
const POLICIES = {
  strict: defaultPolicy,
  open: {
    ...defaultPolicy,
    sharedCacheAllowedIn: [/^src\/lib\/cached\//],
    privateCacheAllowedIn: [/^src\/features\/[^/]+\/cached\.ts$/],
  },
};

// ---------------------------------------------------------------------------
// Fixture support
//   // @path <virtual repo path>          first line: where the file "lives"
//   // @expect <strict|open|*>:<rule-id>  on a line: that line must report it
// A fixture passes only if actual violations match the markers exactly.
// ---------------------------------------------------------------------------

function loadFixture(name) {
  const text = fs.readFileSync(path.join(FIXTURE_DIR, name), "utf8");
  const virtualPath = /@path\s+(\S+)/.exec(text)?.[1];
  assert.ok(virtualPath, `${name} needs a "// @path" header`);

  const expected = { strict: [], open: [] };
  text.split("\n").forEach((line, index) => {
    for (const [, profile, ruleId] of line.matchAll(/@expect\s+(\*|strict|open):([\w-]+)/g)) {
      for (const key of profile === "*" ? ["strict", "open"] : [profile]) {
        expected[key].push(`${index + 1}:${ruleId}`);
      }
    }
  });
  return { text, virtualPath, expected };
}

const keys = (violations) => [...new Set(violations.map((v) => `${v.line}:${v.ruleId}`))].sort();
const sorted = (list) => [...new Set(list)].sort();
const analyze = (text, relPath, profile = "strict") => analyzeSource(text, relPath, POLICIES[profile]);
const ruleIds = (violations) => violations.map((v) => v.ruleId);

function checkFixture(name) {
  const { text, virtualPath, expected } = loadFixture(name);
  for (const profile of ["strict", "open"]) {
    test(`${name} [${profile}]`, () => {
      assert.deepEqual(keys(analyze(text, virtualPath, profile)), sorted(expected[profile]));
    });
  }
}

// ---------------------------------------------------------------------------
// 1-7. Required scenarios, as fixtures
// ---------------------------------------------------------------------------

describe("fixtures", () => {
  checkFixture("safe-static-component.tsx.fixture"); // 1. safe static Server Component
  checkFixture("shared-use-cache.tsx.fixture"); // 2. prohibited shared scope (function level)
  checkFixture("shared-use-cache-file-level.ts.fixture"); // 2. prohibited shared scope (file level)
  checkFixture("private-and-remote.ts.fixture"); // private/remote directives
  checkFixture("unstable-cache.ts.fixture"); // 3. unsafe unstable_cache
  checkFixture("request-api-in-cache.tsx.fixture"); // 4. request APIs inside a shared scope
  checkFixture("protected-data-in-cache.ts.fixture"); // 5. protected employee/review data in a scope
  checkFixture("safe-request-time-query.ts.fixture"); // 6. safe request-time data fetching
  checkFixture("allowed-shared-cache.tsx.fixture"); // 7. allowed pattern (only if policy approves)
  checkFixture("allowed-private-cache.ts.fixture"); // 7. allowed private pattern (only if approved)
});

describe("reporting", () => {
  test("reports file, line, column, rule, message and fix", () => {
    const { text, virtualPath } = loadFixture("shared-use-cache.tsx.fixture");
    const [violation, ...rest] = analyze(text, virtualPath);

    assert.equal(rest.length, 0);
    assert.equal(violation.file, "src/app/shared.tsx");
    assert.equal(violation.line, 3);
    assert.equal(violation.column, 3); // two-space indent, then the directive
    assert.equal(violation.ruleId, "use-cache-directive");
    assert.equal(violation.severity, "error");
    assert.match(violation.message, /not approved/);
    assert.match(violation.hint, /Suspense/);
  });

  test("reports every protected-data hit with its own line", () => {
    const { text, virtualPath } = loadFixture("protected-data-in-cache.ts.fixture");
    const hits = analyze(text, virtualPath, "open").filter((v) => v.ruleId === "cache-scope-protected-data");

    assert.deepEqual(
      hits.map((v) => v.line),
      [5, 8, 9, 10], // accessToken, createClient, from("employees"), rpc
    );
    assert.match(hits[2].message, /"employees"/);
  });

  test("an approved path does not weaken the request-API rule", () => {
    const { text, virtualPath } = loadFixture("request-api-in-cache.tsx.fixture");
    const open = analyze(text, virtualPath, "open");

    assert.deepEqual(ruleIds(open), [
      "cache-scope-request-api",
      "cache-scope-request-api",
      "cache-scope-request-api",
    ]);
  });
});

// ---------------------------------------------------------------------------
// Directive handling
// ---------------------------------------------------------------------------

describe("directives", () => {
  test("ignores use client and use server directives", () => {
    const source = `"use client";\nexport function A() { "use server"; return 1; }\n`;
    assert.deepEqual(analyze(source, "src/components/a.tsx"), []);
  });

  test("flags an unrecognized use cache variant", () => {
    const source = `export async function A() {\n  "use cache: banana";\n  return 1;\n}\n`;
    assert.deepEqual(keys(analyze(source, "src/lib/a.ts", "open")), ["2:use-cache-directive"]);
  });

  test("the same shared scope is rejected outside the approved path", () => {
    const { text } = loadFixture("allowed-shared-cache.tsx.fixture");
    // Line 4 is the next/cache import, line 7 is the directive.
    assert.deepEqual(keys(analyze(text, "src/app/guide.tsx", "open")), [
      "4:cache-api-outside-approved-scope",
      "7:use-cache-directive",
    ]);
  });

  test("an approved shared scope must call cacheLife()", () => {
    const source = `export async function A() {\n  "use cache";\n  return 1;\n}\n`;
    assert.deepEqual(keys(analyze(source, "src/lib/cached/a.ts", "open")), ["2:cache-scope-missing-cachelife"]);
  });

  test("an approved shared scope still rejects user-specific parameters", () => {
    const source = [
      `import { cacheLife } from "next/cache";`,
      `export async function Greeting(userId: string) {`,
      `  "use cache";`,
      `  cacheLife("hours");`,
      `  return userId;`,
      `}`,
    ].join("\n");
    assert.deepEqual(keys(analyze(source, "src/lib/cached/a.tsx", "open")), [
      "2:cache-scope-protected-data",
      "5:cache-scope-protected-data",
    ]);
  });

  test("detects request APIs imported as a namespace", () => {
    const source = [
      `import * as next from "next/headers";`,
      `export async function A() {`,
      `  "use cache";`,
      `  return (await next.cookies()).get("x");`,
      `}`,
    ].join("\n");
    assert.ok(ruleIds(analyze(source, "src/lib/cached/a.ts", "open")).includes("cache-scope-request-api"));
  });

  test("a file-level scope that imports next/headers is flagged at the import", () => {
    const source = `"use cache";\nimport { cookies } from "next/headers";\nexport async function A() { return cookies; }\n`;
    assert.ok(keys(analyze(source, "src/lib/cached/a.ts", "open")).includes("2:cache-scope-request-api"));
  });
});

// ---------------------------------------------------------------------------
// Other caching mechanisms
// ---------------------------------------------------------------------------

describe("other mechanisms", () => {
  test("route segment config is rejected in route files only", () => {
    const source = `export const revalidate = 60;\nexport const maxDuration = 60;\nexport default function Page() { return null; }\n`;
    assert.deepEqual(keys(analyze(source, "src/app/manager/page.tsx")), ["1:segment-config"]);
    assert.deepEqual(analyze(source, "src/lib/limits.ts"), []);
  });

  test("fetch options that persist responses are rejected", () => {
    const source = [
      `export async function A(url: string) {`,
      `  await fetch(url, { cache: "force-cache" });`,
      `  await fetch(url, { next: { revalidate: 60 } });`,
      `  await fetch(url, { cache: "no-store" });`,
      `  await fetch(url);`,
      `}`,
    ].join("\n");
    assert.deepEqual(keys(analyze(source, "src/lib/net.ts")), ["2:fetch-cache-option", "3:fetch-cache-option"]);
  });

  test("caching libraries are rejected in server code but not in tests", () => {
    const source = [
      `import LRU from "lru-cache";`,
      `const redis = require("ioredis");`,
      `export const lazy = () => import("@upstash/redis");`,
    ].join("\n");
    assert.deepEqual(keys(analyze(source, "src/lib/store.ts")), ["1:cache-library", "2:cache-library", "3:cache-library"]);
    assert.deepEqual(analyze(source, "e2e/helper.ts"), []);
    assert.deepEqual(analyze(source, "src/lib/store.test.ts"), []);
  });

  test("module-level cache containers are rejected, ordinary constants are not", () => {
    const source = [
      `import { cache } from "react";`,
      `const userCache = new Map<string, string>();`,
      `const memo = {};`,
      `const LABELS = new Map([["a", "b"]]);`,
      `const cachedLoader = cache(async () => 1);`,
      `export function f() { const localCache = new Map(); return localCache; }`,
    ].join("\n");
    assert.deepEqual(keys(analyze(source, "src/lib/store.ts")), ["2:module-level-cache", "3:module-level-cache"]);
  });

  test("shared caching headers are rejected, private ones are not", () => {
    const source = [
      `export const a = "public, s-maxage=60";`,
      `export const b = "max-age=0, stale-while-revalidate=30";`,
      `export const c = "private, no-store";`,
      `// "public, s-maxage=60" in a comment is ignored`,
    ].join("\n");
    assert.deepEqual(keys(analyze(source, "src/lib/headers.ts")), ["1:public-cache-header", "2:public-cache-header"]);
    assert.deepEqual(analyze(source, "e2e/headers.spec.ts"), []);
  });

  test("anything outside src and supabase/functions is not treated as server code", () => {
    const source = `const resultCache = new Map();\nexport const x = "s-maxage=60";\n`;
    assert.deepEqual(analyze(source, "scripts/tool.mjs"), []);
  });
});

// ---------------------------------------------------------------------------
// next.config
// ---------------------------------------------------------------------------

describe("next.config", () => {
  const good = `export default { cacheComponents: true, partialPrefetching: true };\n`;

  test("the approved configuration passes", () => {
    assert.deepEqual(analyze(good, "next.config.ts"), []);
  });

  test("cacheComponents must be literally true", () => {
    for (const config of [
      `export default { partialPrefetching: true };\n`,
      `export default { cacheComponents: false, partialPrefetching: true };\n`,
    ]) {
      const result = analyze(config, "next.config.ts");
      assert.deepEqual(ruleIds(result), ["next-config"]);
      assert.equal(result[0].severity, "error");
    }
  });

  test("persistent and client-cache options are rejected", () => {
    const config = `export default { cacheComponents: true, partialPrefetching: true, cacheHandlers: {}, experimental: { staleTimes: { dynamic: 30 } } };\n`;
    assert.deepEqual(ruleIds(analyze(config, "next.config.ts")), ["next-config", "next-config"]);
  });

  test("missing partialPrefetching is only a warning", () => {
    const [violation, ...rest] = analyze(`export default { cacheComponents: true };\n`, "next.config.ts");
    assert.equal(rest.length, 0);
    assert.equal(violation.severity, "warning");
  });

  test("a CDN caching header in next.config is rejected", () => {
    const config = `export default { cacheComponents: true, partialPrefetching: true, headers: async () => [{ source: "/", headers: [{ key: "Cache-Control", value: "public, s-maxage=60" }] }] };\n`;
    assert.deepEqual(ruleIds(analyze(config, "next.config.ts")), ["public-cache-header"]);
  });
});

// ---------------------------------------------------------------------------
// The command line tool, run against temporary directories
// ---------------------------------------------------------------------------

describe("CLI", () => {
  function withRepo(files, run) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "cache-boundaries-"));
    try {
      for (const [relative, content] of Object.entries(files)) {
        const target = path.join(root, relative);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, content);
      }
      const result = spawnSync(process.execPath, [CLI, "--root", root], { encoding: "utf8" });
      run(result);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }

  const goodConfig = `export default { cacheComponents: true, partialPrefetching: true };\n`;

  test("passes on a clean repository", () => {
    withRepo({ "next.config.ts": goodConfig, "src/app/page.tsx": `export default function P() { return null; }\n` }, (r) => {
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, /passed: 2 files scanned/);
    });
  });

  test("fails with file:line:column and exit code 1 on a violation", () => {
    withRepo(
      { "next.config.ts": goodConfig, "src/app/page.tsx": `export async function A() {\n  "use cache";\n  return 1;\n}\n` },
      (r) => {
        assert.equal(r.status, 1);
        assert.match(r.stderr, /src\/app\/page\.tsx:2:3 {2}error {2}\[use-cache-directive\]/);
        assert.match(r.stderr, /Fix:/);
        assert.match(r.stderr, /FAILED: 1 error\(s\)/);
      },
    );
  });

  test("scans directories created later without any configuration", () => {
    withRepo(
      { "next.config.ts": goodConfig, "brand-new/deep/folder/thing.ts": `import { unstable_cache } from "next/cache";\nexport const x = unstable_cache;\n` },
      (r) => {
        assert.equal(r.status, 1);
        assert.match(r.stderr, /brand-new\/deep\/folder\/thing\.ts:1:/);
      },
    );
  });

  test("skips only the documented excluded directories", () => {
    const violating = `"use cache";\nexport const x = 1;\n`;
    withRepo(
      {
        "next.config.ts": goodConfig,
        "node_modules/pkg/index.js": violating,
        ".next/server/page.js": violating,
        "public/legacy.js": violating,
        "scripts/cache-boundaries/__fixtures__/sample.ts": violating,
      },
      (r) => assert.equal(r.status, 0, r.stderr),
    );
    withRepo({ "next.config.ts": goodConfig, "not-excluded/page.ts": violating }, (r) => assert.equal(r.status, 1));
  });

  test("a warning does not fail the run", () => {
    withRepo({ "next.config.ts": `export default { cacheComponents: true };\n` }, (r) => {
      assert.equal(r.status, 0);
      assert.match(r.stderr, /warning {2}\[next-config\]/);
    });
  });

  test("scanning zero files is a failure, not a pass", () => {
    withRepo({ "README.md": "# nothing to scan\n" }, (r) => {
      assert.equal(r.status, 1);
      assert.match(r.stderr, /scanned 0 files/);
    });
  });
});

// ===========================================================================
// Reliability improvements (parse errors, config verification, scanner,
// strict default policy). Added on top of the original suite above.
// ===========================================================================

const joinLines = (...parts) => parts.join("\n");
const where = (violations) => violations.map((v) => `${v.ruleId}@${v.line}:${v.column}`);

describe("strict default policy", () => {
  test("no cache location is approved by default", () => {
    // Approving shared or private caching must be a deliberate, reviewed change
    // to BOTH policy.mjs and this test.
    assert.deepEqual(defaultPolicy.sharedCacheAllowedIn, [], "sharedCacheAllowedIn must be empty by default");
    assert.deepEqual(defaultPolicy.privateCacheAllowedIn, [], "privateCacheAllowedIn must be empty by default");
  });
});

describe("syntax errors fail closed", () => {
  test("a file whose only problem is a syntax error is reported, with an exact position", () => {
    const [violation, ...rest] = analyze("const broken = ;\n", "src/lib/broken.ts");

    assert.equal(rest.length, 0);
    assert.equal(violation.ruleId, "parse-error");
    assert.equal(violation.severity, "error");
    assert.equal(violation.file, "src/lib/broken.ts");
    assert.equal(violation.line, 1);
    assert.equal(violation.column, 16);
    assert.match(violation.message, /TS1109/);
  });

  test("a recovered file reports the syntax error AND the real violation", () => {
    const source = joinLines("export async function f() {", '  "use cache";', "  return 1;", "}", "const broken = ;");
    assert.deepEqual(where(analyze(source, "src/lib/a.ts")), ["use-cache-directive@2:3", "parse-error@5:16"]);
  });

  test("constructs that swallow the rest of the file can no longer hide a violation", () => {
    const hidden = {
      "unterminated block comment": ["src/lib/a.ts", joinLines("/* oops", "export async function f() {", '  "use cache";', "}")],
      "unterminated template literal": ["src/lib/a.ts", joinLines("const t = `oops", "export async function f() {", '  "use cache";', "}")],
      "unclosed JSX element": ["src/lib/a.tsx", joinLines("export const a = <div>", "export async function f() {", '  "use cache";', "}")],
    };
    for (const [label, [relPath, source]] of Object.entries(hidden)) {
      const result = analyze(source, relPath);
      assert.ok(ruleIds(result).includes("parse-error"), `${label}: expected a parse-error, got ${where(result)}`);
    }
    assert.deepEqual(where(analyze(hidden["unterminated block comment"][1], "src/lib/a.ts")), ["parse-error@4:2"]);
  });

  test("merge-conflict markers are reported at each marker", () => {
    const source = joinLines("<<<<<<< HEAD", "export const a = 1;", "=======", "export const a = 2;", ">>>>>>> branch");
    assert.deepEqual(where(analyze(source, "src/lib/a.ts")), ["parse-error@1:1", "parse-error@3:1", "parse-error@5:1"]);
  });

  test("TypeScript-only syntax in a JavaScript file is a parse error", () => {
    assert.deepEqual(where(analyze("export function f(a: string) { return a; }\n", "src/lib/a.js")), ["parse-error@1:22"]);
  });

  test("valid declaration, TSX and ESM files are not flagged", () => {
    assert.deepEqual(analyze('declare module "x" { export const a: number; }\n', "types/x.d.ts"), []);
    assert.deepEqual(
      analyze("export default () => <div>{[1].map((n) => <b key={n}>{n}</b>)}</div>;\n", "src/app/x.tsx"),
      [],
    );
    assert.deepEqual(analyze("const r = await Promise.resolve(1);\nexport default r;\n", "scripts/x.mjs"), []);
  });

  test("the CLI fails for a malformed file with exact file, line and column", () => {
    withTempRepo({ "next.config.ts": GOOD_CONFIG, "src/lib/broken.ts": "const broken = ;\n" }, (root) => {
      const result = runCli(root);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /src\/lib\/broken\.ts:1:16 {2}error {2}\[parse-error\]/);
    });
  });

  test("the CLI fails when a syntax error hides a violation", () => {
    const source = joinLines("/* oops", "export async function f() {", '  "use cache";', "}");
    withTempRepo({ "next.config.ts": GOOD_CONFIG, "src/lib/hidden.ts": source }, (root) => {
      const result = runCli(root);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /src\/lib\/hidden\.ts:4:2 {2}error {2}\[parse-error\]/);
    });
  });
});

describe("next.config verification", () => {
  const verify = (code, relPath = "next.config.ts") => analyze(code, relPath);

  test("accepts the shapes real configs use", () => {
    const shapes = {
      "inline default export": `export default { cacheComponents: true, partialPrefetching: true };\n`,
      "typed const with satisfies and as": joinLines(
        `import type { NextConfig } from "next";`,
        `const nextConfig = { cacheComponents: true, partialPrefetching: true } satisfies NextConfig;`,
        `export default nextConfig as NextConfig;`,
      ),
      "const with a type annotation": joinLines(
        `import type { NextConfig } from "next";`,
        `const nextConfig: NextConfig = { cacheComponents: true, partialPrefetching: true, turbopack: { rules: {} } };`,
        `export default nextConfig;`,
      ),
    };
    for (const [label, code] of Object.entries(shapes)) {
      assert.deepEqual(verify(code), [], label);
    }
    assert.deepEqual(
      verify(`module.exports = { cacheComponents: true, partialPrefetching: true };\n`, "next.config.js"),
      [],
    );
  });

  test("the repository's real next.config.ts is accepted", () => {
    const real = fs.readFileSync(path.join(here, "..", "..", "next.config.ts"), "utf8");
    assert.deepEqual(verify(real), []);
  });

  test("nested experimental.cacheComponents is not accepted as proof", () => {
    const result = verify(`export default { experimental: { cacheComponents: true }, partialPrefetching: true };\n`);

    assert.deepEqual(ruleIds(result), ["next-config", "next-config"]);
    assert.match(result[0].message, /required at the top level/);
    assert.match(result[1].message, /legacy location/);
  });

  test("a legacy nested value next to the top-level value is still rejected", () => {
    const result = verify(
      `export default { cacheComponents: true, partialPrefetching: true, experimental: { cacheComponents: false } };\n`,
    );
    assert.deepEqual(ruleIds(result), ["next-config"]);
    assert.match(result[0].message, /legacy location/);
  });

  test("cacheComponents must be the literal true, written directly", () => {
    const bad = {
      missing: `export default { partialPrefetching: true };\n`,
      false: `export default { cacheComponents: false, partialPrefetching: true };\n`,
      "string 'true'": `export default { cacheComponents: "true", partialPrefetching: true };\n`,
      expression: `export default { cacheComponents: !!1, partialPrefetching: true };\n`,
      "env flag": `export default { cacheComponents: process.env.CC === "1", partialPrefetching: true };\n`,
      shorthand: `const cacheComponents = true;\nexport default { cacheComponents, partialPrefetching: true };\n`,
    };
    for (const [label, code] of Object.entries(bad)) {
      const result = verify(code);
      assert.deepEqual(ruleIds(result), ["next-config"], label);
      assert.equal(result[0].severity, "error", label);
    }
  });

  test("a missing cacheComponents is reported at the config object", () => {
    assert.deepEqual(where(verify(`export default { partialPrefetching: true };\n`)), ["next-config@1:16"]);
  });

  test("unrelated nested properties never cause errors", () => {
    const code = joinLines(
      "export default {",
      "  cacheComponents: true,",
      "  partialPrefetching: true,",
      "  cacheLife: { useCache: { stale: 1, revalidate: 2, expire: 3 }, staleTimes: { stale: 1, revalidate: 2, expire: 3 } },",
      "  images: { cacheHandlers: 1 },",
      "  async headers() {",
      "    return [{ source: '/', headers: [{ key: 'staleTimes', value: 'x' }] }];",
      "  },",
      "};",
    );
    assert.deepEqual(verify(code), []);
  });

  test("forbidden options are rejected at the top level and directly inside experimental", () => {
    const code = `export default { cacheComponents: true, partialPrefetching: true, cacheHandler: "x", cacheHandlers: {}, experimental: { staleTimes: {}, useCache: true, dynamicIO: true } };\n`;
    const result = verify(code);

    assert.deepEqual(ruleIds(result), Array(5).fill("next-config"));
    assert.deepEqual(
      result.map((v) => /`([^`]+)`/.exec(v.message)[1]),
      ["cacheHandler", "cacheHandlers", "experimental.staleTimes", "experimental.useCache", "experimental.dynamicIO"],
    );
  });

  test("a config that cannot be statically verified is an explicit error", () => {
    const unverifiable = {
      "spread in the top-level config": `const base = {};\nexport default { ...base, cacheComponents: true, partialPrefetching: true };\n`,
      "computed property name": `const k = "a";\nexport default { [k]: 1, cacheComponents: true };\n`,
      "wrapper call": `import wrap from "x";\nexport default wrap({ cacheComponents: true, partialPrefetching: true });\n`,
      "function config": `export default () => ({ cacheComponents: true });\n`,
      "imported config": `import config from "./config";\nexport default config;\n`,
      "let variable": `let config = { cacheComponents: true };\nexport default config;\n`,
      "no export": `const config = { cacheComponents: true };\n`,
      "experimental is a variable": `const e = {};\nexport default { cacheComponents: true, partialPrefetching: true, experimental: e };\n`,
      "spread inside experimental": `export default { cacheComponents: true, partialPrefetching: true, experimental: { ...{} } };\n`,
    };
    for (const [label, code] of Object.entries(unverifiable)) {
      const result = verify(code);
      assert.deepEqual(ruleIds(result), ["next-config-unverifiable"], label);
      assert.equal(result[0].severity, "error", label);
      assert.match(result[0].message, /cannot be statically verified/, label);
      assert.match(result[0].hint, /plain object literal/, label);
    }
  });

  test("the CLI fails with an actionable message for an unreadable config", () => {
    withTempRepo({ "next.config.ts": `import wrap from "x";\nexport default wrap({ cacheComponents: true });\n` }, (root) => {
      const result = runCli(root);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /next\.config\.ts:2:16 {2}error {2}\[next-config-unverifiable\]/);
      assert.match(result.stderr, /Fix: Export a plain object literal/);
    });
  });
});

describe("segment configuration", () => {
  const route = (name) => analyze(`export const ${name} = 1;\n`, "src/app/manager/page.tsx");

  test("every unsupported or deprecated option is rejected", () => {
    for (const name of ["dynamic", "revalidate", "fetchCache", "runtime", "experimental_ppr", "dynamicParams", "preferredRegion"]) {
      assert.deepEqual(where(route(name)), ["segment-config@1:14"], name);
    }
  });

  test("supported Next.js 16 options are not rejected", () => {
    for (const name of ["maxDuration", "prefetch", "instant", "ensureStatic", "metadata", "viewport"]) {
      assert.deepEqual(route(name), [], name);
    }
    const functions = joinLines(
      "export async function generateStaticParams() { return []; }",
      "export async function generateMetadata() { return {}; }",
    );
    assert.deepEqual(analyze(functions, "src/app/manager/page.tsx"), []);
  });
});

describe("duplicate reports", () => {
  test("a violation inside nested cache scopes is reported once", () => {
    const source = joinLines(
      `import { cacheLife } from "next/cache";`,
      `import { cookies } from "next/headers";`,
      `export async function outer() {`,
      `  "use cache";`,
      `  cacheLife("hours");`,
      `  async function inner() {`,
      `    "use cache";`,
      `    cacheLife("hours");`,
      `    return (await cookies()).get("x");`,
      `  }`,
      `  return inner();`,
      `}`,
    );
    const result = analyze(source, "src/lib/cached/a.ts", "open");

    assert.deepEqual(where(result), ["cache-scope-request-api@9:19"]);
  });

  test("distinct violations on different lines are all kept", () => {
    const source = joinLines(
      "export async function a() {",
      '  "use cache";',
      "  return 1;",
      "}",
      "export async function b() {",
      '  "use cache";',
      "  return 2;",
      "}",
    );
    assert.deepEqual(where(analyze(source, "src/lib/a.ts")), ["use-cache-directive@2:3", "use-cache-directive@6:3"]);
  });
});

describe("scanner reliability", () => {
  test("symbolic links are not followed and are reported as warnings", (t) => {
    withTempRepo({ "next.config.ts": GOOD_CONFIG, "real/a.ts": "export const ok = 1;\n", "src/.keep.ts": "export {};\n" }, (root) => {
      try {
        fs.symlinkSync("../real/a.ts", path.join(root, "src", "linked-file.ts"));
        fs.symlinkSync("../real", path.join(root, "src", "linked-dir"));
        fs.symlinkSync("/nonexistent/target.ts", path.join(root, "src", "broken.ts"));
        fs.symlinkSync("../real/a.ts", path.join(root, "src", "picture.png")); // not code: ignored
        fs.symlinkSync("../real", path.join(root, "node_modules")); // excluded name: ignored
      } catch {
        return t.skip("symbolic links are not available on this platform");
      }

      const result = runCli(root);
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stderr, /src\/broken\.ts:1:1 {2}warning {2}\[skipped-symlink\]/);
      assert.match(result.stderr, /src\/linked-dir:1:1 {2}warning {2}\[skipped-symlink\]/);
      assert.match(result.stderr, /src\/linked-file\.ts:1:1 {2}warning {2}\[skipped-symlink\]/);
      assert.doesNotMatch(result.stderr, /picture\.png|node_modules/);
      assert.match(result.stdout, /3 warning\(s\)/);
    });
  });

  test("a violation behind a symlink is still found at its real path", (t) => {
    withTempRepo({ "next.config.ts": GOOD_CONFIG, "real/bad.ts": '"use cache";\nexport const x = 1;\n', "src/.keep.ts": "export {};\n" }, (root) => {
      try {
        fs.symlinkSync("../real", path.join(root, "src", "linked"));
      } catch {
        return t.skip("symbolic links are not available on this platform");
      }
      const result = runCli(root);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /^real\/bad\.ts:1:1 {2}error {2}\[use-cache-directive\]/m);
    });
  });

  const canTestPermissions = process.platform !== "win32" && process.getuid?.() !== 0;

  test("an unreadable file fails with its exact path, and other files are still checked", { skip: !canTestPermissions }, () => {
    withTempRepo(
      { "next.config.ts": GOOD_CONFIG, "src/locked.ts": "export const a = 1;\n", "src/bad.ts": '"use cache";\nexport const x = 1;\n' },
      (root) => {
        const locked = path.join(root, "src", "locked.ts");
        fs.chmodSync(locked, 0o000);
        try {
          const result = runCli(root);
          assert.equal(result.status, 1);
          assert.match(result.stderr, /src\/locked\.ts:1:1 {2}error {2}\[unreadable-file\]/);
          assert.ok(result.stderr.includes(`Could not read file "${locked}"`), result.stderr);
          assert.match(result.stderr, /EACCES/);
          assert.doesNotMatch(result.stderr, /EACCES: EACCES/);
          assert.match(result.stderr, /src\/bad\.ts:1:1 {2}error {2}\[use-cache-directive\]/);
        } finally {
          fs.chmodSync(locked, 0o644);
        }
      },
    );
  });

  test("an unreadable directory fails with its exact path", { skip: !canTestPermissions }, () => {
    withTempRepo({ "next.config.ts": GOOD_CONFIG, "src/secret/a.ts": "export const a = 1;\n" }, (root) => {
      const secret = path.join(root, "src", "secret");
      fs.chmodSync(secret, 0o000);
      try {
        const result = runCli(root);
        assert.equal(result.status, 1);
        assert.match(result.stderr, /src\/secret:1:1 {2}error {2}\[unreadable-directory\]/);
        assert.ok(result.stderr.includes(`Could not read directory "${secret}"`), result.stderr);
      } finally {
        fs.chmodSync(secret, 0o755);
      }
    });
  });

  test("an analyzer crash is reported for that file and never skipped", () => {
    withTempRepo({ "src/a.ts": '"use cache";\nexport const x = 1;\n', "src/b.ts": "export const y = 1;\n" }, (root) => {
      // A policy that breaks the analyzer on files containing a directive.
      const broken = { ...defaultPolicy, sharedCacheAllowedIn: null };
      const { filesScanned, violations } = checkRepository(root, broken);

      assert.equal(filesScanned, 2);
      const crash = violations.find((v) => v.ruleId === "analysis-failed");
      assert.ok(crash, "expected an analysis-failed violation");
      assert.equal(crash.file, "src/a.ts");
      assert.equal(crash.severity, "error");
      assert.match(crash.message, /crashed while analyzing/);
    });
  });
});

// ---------------------------------------------------------------------------
// Helpers for the groups above
// ---------------------------------------------------------------------------

const GOOD_CONFIG = `export default { cacheComponents: true, partialPrefetching: true };\n`;

const runCli = (root) => spawnSync(process.execPath, [CLI, "--root", root], { encoding: "utf8" });

function withTempRepo(files, run) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cache-boundaries-"));
  try {
    for (const [relative, content] of Object.entries(files)) {
      const target = path.join(root, relative);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content);
    }
    return run(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

// ===========================================================================
// Final review fixes: competing config exports, severity in deduplication,
// and a leading byte order mark.
// ===========================================================================

describe("competing next.config export forms", () => {
  const GOOD = `{ cacheComponents: true, partialPrefetching: true }`;
  const BAD = `{ cacheComponents: false, partialPrefetching: true }`;

  test("a good ESM export followed by a bad CommonJS export is unverifiable", () => {
    const result = analyze(`export default ${GOOD};\nmodule.exports = ${BAD};\n`, "next.config.ts");

    assert.deepEqual(where(result), ["next-config-unverifiable@2:1"]);
    assert.equal(result[0].severity, "error");
    assert.match(result[0].message, /2 export forms/);
    assert.match(result[0].message, /cannot be determined/);
  });

  test("a bad ESM export followed by a good CommonJS export is unverifiable too", () => {
    // The last export must never win silently, in either order.
    const result = analyze(`export default ${BAD};\nmodule.exports = ${GOOD};\n`, "next.config.ts");

    assert.deepEqual(where(result), ["next-config-unverifiable@2:1"]);
    assert.equal(result[0].severity, "error");
  });

  test("two export forms are rejected even when both are valid", () => {
    assert.deepEqual(
      where(analyze(`export default ${GOOD};\nmodule.exports = ${GOOD};\n`, "next.config.ts")),
      ["next-config-unverifiable@2:1"],
    );
    assert.deepEqual(
      where(analyze(`module.exports = ${GOOD};\nmodule.exports = ${GOOD};\n`, "next.config.js")),
      ["next-config-unverifiable@2:1"],
    );
  });

  test("a single export form of either kind is still accepted", () => {
    assert.deepEqual(analyze(`export default ${GOOD};\n`, "next.config.ts"), []);
    assert.deepEqual(analyze(`module.exports = ${GOOD};\n`, "next.config.js"), []);
    assert.deepEqual(analyze(`const c = ${GOOD};\nexport default c;\n`, "next.config.ts"), []);
  });

  test("assigning a property of module.exports is not a second export form", () => {
    assert.deepEqual(analyze(`export default ${GOOD};\nmodule.exports.extra = 1;\n`, "next.config.ts"), []);
  });

  test("the CLI fails for competing exports with an actionable message", () => {
    const config = `export default ${GOOD};\nmodule.exports = ${BAD};\n`;
    withTempRepo({ "next.config.ts": config }, (root) => {
      const result = runCli(root);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /next\.config\.ts:2:1 {2}error {2}\[next-config-unverifiable\]/);
      assert.match(result.stderr, /Fix: Export a plain object literal/);
    });
  });
});

describe("severity in deduplication", () => {
  test("an error and a warning at the same rule and position both survive", () => {
    const result = analyze("export default {};\n", "next.config.ts");

    assert.deepEqual(where(result), ["next-config@1:16", "next-config@1:16"]);
    assert.deepEqual(result.map((v) => v.severity).sort(), ["error", "warning"]);
    assert.match(result.find((v) => v.severity === "error").message, /cacheComponents/);
    assert.match(result.find((v) => v.severity === "warning").message, /partialPrefetching/);
  });

  test("the CLI fails for that config and still prints the warning", () => {
    withTempRepo({ "next.config.ts": "export default {};\n" }, (root) => {
      const result = runCli(root);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /next\.config\.ts:1:16 {2}error {2}\[next-config\]/);
      assert.match(result.stderr, /next\.config\.ts:1:16 {2}warning {2}\[next-config\]/);
    });
  });

  test("identical findings from nested scopes are still collapsed to one", () => {
    const source = joinLines(
      `import { cacheLife } from "next/cache";`,
      `import { cookies } from "next/headers";`,
      `export async function outer() {`,
      `  "use cache";`,
      `  cacheLife("hours");`,
      `  async function inner() {`,
      `    "use cache";`,
      `    cacheLife("hours");`,
      `    return (await cookies()).get("x");`,
      `  }`,
      `  return inner();`,
      `}`,
    );
    assert.deepEqual(where(analyze(source, "src/lib/cached/a.ts", "open")), ["cache-scope-request-api@9:19"]);
  });
});

describe("leading byte order mark", () => {
  const BOM = "\uFEFF";

  test("a syntax error on line 1 is reported at the column an editor shows", () => {
    assert.deepEqual(where(analyze(`${BOM}const b = ;\n`, "src/lib/a.ts")), ["parse-error@1:11"]);
    assert.deepEqual(where(analyze("const b = ;\n", "src/lib/a.ts")), ["parse-error@1:11"]);
  });

  test("a directive on line 1 is reported at column 1", () => {
    const source = '"use cache";\nexport const x = 1;\n';
    assert.deepEqual(where(analyze(BOM + source, "src/lib/a.ts")), ["use-cache-directive@1:1"]);
    assert.deepEqual(where(analyze(source, "src/lib/a.ts")), ["use-cache-directive@1:1"]);
  });

  test("positions on later lines are unchanged, with LF and CRLF line endings", () => {
    const lf = joinLines("export const a = 1;", "const b = ;", "export async function f() {", '  "use cache";', "  return 1;", "}", "");
    const crlf = lf.replaceAll("\n", "\r\n");

    for (const [label, text] of [["LF", lf], ["CRLF", crlf]]) {
      assert.deepEqual(where(analyze(BOM + text, "src/lib/a.ts")), where(analyze(text, "src/lib/a.ts")), label);
      assert.deepEqual(
        where(analyze(BOM + text, "src/lib/a.ts")),
        ["parse-error@2:11", "use-cache-directive@4:3"],
        label,
      );
    }
  });

  test("a BOM never changes any finding, only the leading character is removed", () => {
    const source = joinLines(
      `import { unstable_cache } from "next/cache";`,
      `const memoCache = new Map();`,
      `export const a = unstable_cache(async () => 1, ["a"]);`,
      `export async function f() {`,
      `  "use cache";`,
      `  return memoCache;`,
      `}`,
      "",
    );
    const without = analyze(source, "src/lib/a.ts");

    assert.ok(without.length >= 3, "the sample must contain several findings");
    assert.deepEqual(analyze(BOM + source, "src/lib/a.ts"), without);
  });

  test("a U+FEFF that is not the first character is left alone", () => {
    // Only a leading mark is stripped, so other characters keep their columns.
    assert.deepEqual(where(analyze(`const a = 1;\n${BOM}const b = ;\n`, "src/lib/a.ts")), ["parse-error@2:12"]);
  });

  test("the CLI reports a BOM-prefixed file at the editor's line and column", () => {
    withTempRepo(
      { "next.config.ts": GOOD_CONFIG, "src/lib/bom.ts": `${BOM}"use cache";\nexport const x = 1;\n`, "src/lib/bom-syntax.ts": `${BOM}const b = ;\n` },
      (root) => {
        const result = runCli(root);
        assert.equal(result.status, 1);
        assert.match(result.stderr, /src\/lib\/bom\.ts:1:1 {2}error {2}\[use-cache-directive\]/);
        assert.match(result.stderr, /src\/lib\/bom-syntax\.ts:1:11 {2}error {2}\[parse-error\]/);
      },
    );
  });
});
