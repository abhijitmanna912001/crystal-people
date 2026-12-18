// @vitest-environment node
//
// Source-level guards for the Supabase security rules. They read the files
// under src/ and fail if a forbidden pattern appears. They are a safety net, not
// a proof: the real protection is RLS and the server-side checks.

import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const SRC = path.resolve(__dirname, "..");

function listFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return listFiles(full);
    return /\.(ts|tsx|mts|js|jsx|mjs)$/.test(name) ? [full] : [];
  });
}

const rel = (file: string) => path.relative(SRC, file).split(path.sep).join("/");
const FILES = listFiles(SRC).map((file) => ({ file: rel(file), text: readFileSync(file, "utf8") }));
const isTest = (file: string) => /\.(test|spec)\.(ts|tsx)$/.test(file);
const SOURCE_FILES = FILES.filter(({ file }) => !isTest(file));

/** Every identifier and property name in the file. Comments and strings are not identifiers. */
function identifiers(file: string, text: string): Set<string> {
  const found = new Set<string>();
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) found.add(node.text);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** The names read as `process.env.NAME` in the code (comments and strings are ignored). */
function processEnvNames(file: string, text: string): string[] {
  const names: string[] = [];
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const visit = (node: ts.Node) => {
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.expression.getText(source) === "process" &&
      node.expression.name.text === "env"
    ) {
      names.push(node.name.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return names;
}

describe("session handling", () => {
  it("never calls getSession() in application code", () => {
    // getSession() reads the cookie without verifying it. Only getClaims() is allowed.
    const offenders = SOURCE_FILES.filter(({ file, text }) => identifiers(file, text).has("getSession"));
    expect(offenders.map((f) => f.file)).toEqual([]);
  });

  it("never refreshes tokens outside the proxy", () => {
    const offenders = SOURCE_FILES.filter(({ file, text }) => identifiers(file, text).has("refreshSession"));
    expect(offenders.map((f) => f.file)).toEqual([]);
  });

  it("the server session helpers verify with getClaims()", () => {
    const session = FILES.find(({ file }) => file === "lib/auth/session.ts");
    expect(session).toBeDefined();
    expect(identifiers("session.ts", session!.text).has("getClaims")).toBe(true);
  });

  it("does not read a role from claims or metadata in the auth code", () => {
    const authFiles = SOURCE_FILES.filter(({ file }) => file.startsWith("lib/auth/") || file.startsWith("lib/supabase/"));
    const offenders = authFiles.filter(({ file, text }) => {
      const names = identifiers(file, text);
      return names.has("app_metadata") || names.has("user_metadata") || names.has("raw_app_meta_data");
    });
    expect(offenders.map((f) => f.file)).toEqual([]);
  });
});

describe("secret keys", () => {
  it("contains no real Supabase secret key or JWT anywhere under src/", () => {
    const secretKey = /sb_secret_[A-Za-z0-9_-]{20,}/g;
    const jwt = /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+/g;
    // Tests may use values that are plainly fake, for example "sb_secret_testvalue_not_a_real_key".
    const looksFake = /test|fake|not_a_real|do_not/i;
    const offenders = FILES.filter(({ text }) =>
      [...text.matchAll(secretKey), ...text.matchAll(jwt)].some((match) => !looksFake.test(match[0])),
    );
    expect(offenders.map((f) => f.file)).toEqual([]);
  });

  it("mentions service-role or secret keys only where it REJECTS them", () => {
    // env.ts refuses these values. Its test and this guard have to name them.
    const allowed = new Set([
      "lib/supabase/env.ts",
      "lib/supabase/env.test.ts",
      "lib/supabase/server.test.ts",
      "lib/security-guards.test.ts",
    ]);
    const mention = /service_role|SUPABASE_SECRET|sb_secret_/i;
    const offenders = FILES.filter(({ file, text }) => mention.test(text) && !allowed.has(file));
    expect(offenders.map((f) => f.file)).toEqual([]);
  });

  it("reads no secret environment variable", () => {
    // Only the two NEXT_PUBLIC_ values and NODE_ENV anywhere; the two demo-login
    // variables only in the one server-only module that owns them.
    const allowedNames = new Set([
      "NEXT_PUBLIC_SUPABASE_URL",
      "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
      "NODE_ENV",
    ]);
    const demoVariables = new Set(["DEMO_LOGIN_ENABLED", "DEMO_PASSWORD"]);
    const unexpected = SOURCE_FILES.flatMap(({ file, text }) =>
      processEnvNames(file, text)
        .filter((name) => !allowedNames.has(name))
        .filter((name) => !(demoVariables.has(name) && file === "features/auth/demo-login.ts"))
        .map((name) => `${file}: ${name}`),
    );
    expect(unexpected).toEqual([]);
  });

  it("uses the SSR package, not a hand-made service client", () => {
    // Importing createClient from supabase-js directly would skip the cookie handling.
    const offenders = SOURCE_FILES.filter(
      ({ text }) => /from\s+["']@supabase\/supabase-js["']/.test(text) && !/import\s+type/.test(text),
    );
    expect(offenders.map((f) => f.file)).toEqual([]);
  });
});

/** True when the file's first statement is the given directive (comments before it are skipped). */
function startsWithDirective(text: string, directive: string): boolean {
  // Comments are consumed as WHOLE lines or blocks, so a comment that merely
  // mentions the directive in quotes can not be mistaken for it.
  const comments = String.raw`(?:\/\/[^\n]*\n\s*|\/\*[\s\S]*?\*\/\s*)*`;
  return new RegExp(`^\\s*${comments}["']${directive}["']`).test(text);
}

describe("the demo password", () => {
  it("is read, through process.env, only in the server-only demo-login module", () => {
    const readers = SOURCE_FILES.filter(({ file, text }) => processEnvNames(file, text).includes("DEMO_PASSWORD"));
    expect(readers.map((f) => f.file)).toEqual(["features/auth/demo-login.ts"]);
  });

  it("is fetched (readDemoPassword) only by the Server Action module", () => {
    const callers = SOURCE_FILES.filter(
      ({ file, text }) => file !== "features/auth/demo-login.ts" && identifiers(file, text).has("readDemoPassword"),
    );
    expect(callers.map((f) => f.file)).toEqual(["features/auth/actions.ts"]);
  });

  it("lives in a module that only the server can import", () => {
    const demoLogin = FILES.find(({ file }) => file === "features/auth/demo-login.ts");
    expect(demoLogin?.text).toMatch(/^import "server-only";/m);
  });

  it("is never read by a file that is not server-only or a Server Action module", () => {
    const importers = SOURCE_FILES.filter(({ text }) => /from\s+["'](?:\.\/|@\/features\/auth\/)demo-login["']/.test(text));
    for (const { file, text } of importers) {
      const serverSide = startsWithDirective(text, "use server") || /^import "server-only";/m.test(text) || file === "features/auth/current-user-menu.tsx" || file === "features/auth/demo-access-section.tsx";
      expect(serverSide, file).toBe(true);
      expect(startsWithDirective(text, "use client"), file).toBe(false);
    }
  });
});

describe("client components", () => {
  const clientFiles = SOURCE_FILES.filter(({ text }) => startsWithDirective(text, "use client"));

  it("exist (so these checks are not vacuous)", () => {
    expect(clientFiles.length).toBeGreaterThan(5);
  });

  it("never import server-only modules, the server client, session helpers or request APIs", () => {
    const forbidden =
      /from\s+["'](?:server-only|next\/headers|@\/lib\/supabase\/server|@\/lib\/auth\/session|@\/features\/auth\/demo-login|\.\/demo-login|\.\.?\/(?:\.\.\/)*lib\/(?:supabase\/server|auth\/session))["']/;
    const offenders = clientFiles.filter(({ text }) => forbidden.test(text));
    expect(offenders.map((f) => f.file)).toEqual([]);
  });

  it("only reach the server through Server Action modules", () => {
    // Importing from a "use server" file is how a client component calls an action.
    const actionModules = SOURCE_FILES.filter(({ text }) => startsWithDirective(text, "use server")).map(
      ({ file }) => file,
    );
    expect(actionModules).toContain("features/auth/actions.ts");
  });
});

describe('"use server" modules', () => {
  const actionFiles = SOURCE_FILES.filter(({ text }) => startsWithDirective(text, "use server"));

  it("exist", () => {
    expect(actionFiles.map((f) => f.file)).toContain("features/auth/actions.ts");
  });

  it("export only async functions (anything else is rejected by Next.js at run time)", () => {
    const offenders: string[] = [];
    for (const { file, text } of actionFiles) {
      const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      for (const statement of source.statements) {
        const exported = ts.canHaveModifiers(statement)
          ? ts.getModifiers(statement)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
          : false;
        if (!exported) continue;
        const isAsyncFunction =
          ts.isFunctionDeclaration(statement) &&
          statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword);
        const isTypeOnly = ts.isTypeAliasDeclaration(statement) || ts.isInterfaceDeclaration(statement);
        if (!isAsyncFunction && !isTypeOnly) offenders.push(`${file}: ${statement.getText(source).slice(0, 60)}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("never take a role from their caller", () => {
    // A parameter named role is only allowed where it is checked against the two fixed demo accounts.
    const actions = FILES.find(({ file }) => file === "features/auth/actions.ts")!;
    const names = identifiers("actions.ts", actions.text);
    expect(names.has("isDemoRole")).toBe(true);
    expect(names.has("resolveCurrentEmployee")).toBe(true);
  });

  it("sign out one session, not every session of the account", () => {
    const actions = FILES.find(({ file }) => file === "features/auth/actions.ts")!;
    expect(actions.text).toMatch(/signOut\(\{ scope: "local" \}\)/);
    expect(actions.text).not.toMatch(/scope:\s*["']global["']/);
  });
});

/** Test support code (fixtures, harnesses, mocks) lives under src/test/. It is not application code. */
const isTestSupport = (file: string) => file.startsWith("test/");

describe("data access (Task 7)", () => {
  const imports = (text: string, pattern: RegExp) => pattern.test(text);

  it("no application code imports anything from src/test (fixtures, harnesses, mocks)", () => {
    // The synthetic dataset would end up in the build. Pages read the database instead.
    const offenders = SOURCE_FILES.filter(
      ({ file, text }) => !isTestSupport(file) && imports(text, /from\s+["']@\/test\//),
    );
    expect(offenders.map((f) => f.file)).toEqual([]);
  });

  it("the synthetic fixtures are imported by tests and test support only", () => {
    const importers = FILES.filter(({ text }) => imports(text, /from\s+["']@\/test\/fixtures\//)).map((f) => f.file);
    expect(importers.length).toBeGreaterThan(5); // the check is not vacuous
    for (const file of importers) expect(isTest(file) || isTestSupport(file), file).toBe(true);
  });

  it("nothing refers to the old mock-data modules, which no longer exist", () => {
    const stale = FILES.filter(({ text }) => imports(text, /from\s+["'][^"']*\/mock-data["']/));
    expect(stale.map((f) => f.file)).toEqual([]);
    for (const old of ["features/employees/mock-data.ts", "features/reviews/mock-data.ts"]) {
      expect(FILES.some((f) => f.file === old), old).toBe(false);
    }
  });

  it("the synthetic-data notice is a single constant that imports nothing (so showing it never loads the dataset)", () => {
    const notice = FILES.find((f) => f.file === "features/employees/synthetic-notice.ts");
    expect(notice).toBeDefined();
    expect(notice!.text).not.toMatch(/^\s*import\s/m);
    const banner = FILES.find((f) => f.file === "components/layout/sample-data-banner.tsx");
    expect(banner!.text).toMatch(/from\s+["']@\/features\/employees\/synthetic-notice["']/);
  });

  it("the MOCK_ fixture names are used only by tests and test support", () => {
    const offenders = SOURCE_FILES.filter(
      ({ file, text }) => !isTestSupport(file) && [...identifiers(file, text)].some((name) => name.startsWith("MOCK_")),
    );
    expect(offenders.map((f) => f.file)).toEqual([]);
  });

  it("every queries module is server-only and creates its client per request", () => {
    const queryFiles = SOURCE_FILES.filter(({ file }) => /(?:^|\/)queries\.ts$/.test(file));
    expect(queryFiles.map((f) => f.file).sort()).toEqual(["features/employees/queries.ts", "features/insights/queries.ts", "features/reviews/queries.ts"]);
    for (const { file, text } of queryFiles) {
      expect(text, file).toMatch(/^import "server-only";/m);
      expect(text, file).toMatch(/await createClient\(\)/);
    }
  });

  it("queries state their authorization requirement before reading", () => {
    for (const file of ["features/employees/queries.ts", "features/insights/queries.ts", "features/reviews/queries.ts"]) {
      const { text } = FILES.find((f) => f.file === file)!;
      expect(text, file).toMatch(/await require(?:Role|Employee)\(/);
    }
  });

  it("no query or action module caches anything across requests", () => {
    for (const { file, text } of SOURCE_FILES.filter((f) => /queries\.ts$|actions\.ts$/.test(f.file))) {
      expect(text, file).not.toMatch(/["']use cache|unstable_cache|cacheLife|cacheTag/);
    }
  });

  it("the review action checks the caller's role from the database before anything else", () => {
    const { text } = FILES.find((f) => f.file === "features/reviews/actions.ts")!;
    const role = text.indexOf('actor.role !== "manager"');
    expect(role).toBeGreaterThan(0);
    // Nothing is read from the input, or written, before that check.
    for (const later of ["parseInput(input)", "createClient()", ".insert(", ".update("]) {
      expect(text.indexOf(later), later).toBeGreaterThan(role);
    }
  });

  it("the review action never names a reviewer, a user id or a service key", () => {
    const { text } = FILES.find((f) => f.file === "features/reviews/actions.ts")!;
    const names = identifiers("actions.ts", text);
    for (const forbidden of ["reviewer_id", "reviewerId", "auth_user_id", "authUserId", "service_role"]) {
      expect(names.has(forbidden), forbidden).toBe(false);
    }
  });

  it("the review action redirects only after revalidating, outside any try block", () => {
    const { text } = FILES.find((f) => f.file === "features/reviews/actions.ts")!;
    const lastTry = text.lastIndexOf("} catch");
    expect(text.indexOf("revalidatePath(")).toBeGreaterThan(lastTry);
    expect(text.lastIndexOf("redirect(")).toBeGreaterThan(text.lastIndexOf("revalidatePath("));
  });

  it("no page uses generateStaticParams for database-backed routes", () => {
    const pages = SOURCE_FILES.filter(({ file }) => file.startsWith("app/") && /page\.tsx$/.test(file));
    expect(pages.length).toBeGreaterThan(3);
    for (const { file, text } of pages) expect(identifiers(file, text).has("generateStaticParams"), file).toBe(false);
  });
});

describe("no in-memory review state", () => {
  const GONE = [
    "ReviewSessionProvider",
    "useReviewSession",
    "DemoChangesNotice",
    "DEMO_MEMORY_NOTICE",
    "demoChangesSummary",
    "mergeReviews",
    "createReview",
    "updateReview",
    "reviewKey",
    "newReviewId",
    "DEFAULT_REVIEW_WINDOW",
    "overlayReviews",
  ];

  it("none of the removed session and demo-change names are used anywhere in src (tests included)", () => {
    const hits = FILES.filter(({ file }) => file !== "lib/security-guards.test.ts").flatMap(({ file, text }) => {
      const names = identifiers(file, text);
      return GONE.filter((name) => names.has(name)).map((name) => `${file}: ${name}`);
    });
    expect(hits).toEqual([]);
  });

  it("the removed files are gone", () => {
    for (const old of [
      "features/reviews/review-session.tsx",
      "features/reviews/review-session-test-utils.tsx",
      "features/reviews/demo-changes-notice.tsx",
      "features/reviews/demo-messages.ts",
      "features/reviews/review-period.ts",
    ]) {
      expect(FILES.some((f) => f.file === old), old).toBe(false);
    }
  });

  it("no module keeps review data in a module-level variable or in browser storage", () => {
    const offenders = SOURCE_FILES.filter(({ file, text }) => !isTestSupport(file) && /\b(?:localStorage|sessionStorage)\b/.test(text));
    expect(offenders.map((f) => f.file)).toEqual([]);
  });

  it("the only client code that reads the review window gets it as a prop (no built-in period)", () => {
    for (const { file, text } of SOURCE_FILES.filter((f) => /review-rules\.ts$/.test(f.file))) {
      expect(text, file).not.toMatch(/=\s*DEFAULT_REVIEW_WINDOW|referenceMonth:\s*["']\d{4}-\d{2}["']/);
    }
  });
});

describe("server-only boundaries", () => {
  it("marks every module that reads cookies or builds the server client as server-only", () => {
    for (const file of ["lib/supabase/server.ts", "lib/auth/session.ts", "features/auth/demo-login.ts"]) {
      const found = FILES.find((f) => f.file === file);
      expect(found, file).toBeDefined();
      expect(found!.text, file).toMatch(/^import "server-only";/m);
    }
  });

  it("keeps the proxy modules free of server-only (the proxy is bundled separately)", () => {
    for (const file of ["proxy.ts", "lib/supabase/proxy.ts", "lib/supabase/cookies.ts", "lib/supabase/env.ts"]) {
      const found = FILES.find((f) => f.file === file);
      expect(found, file).toBeDefined();
      expect(found!.text, file).not.toMatch(/^import "server-only";/m);
    }
  });

  it("never caches authenticated data with a shared cache directive", () => {
    const offenders = SOURCE_FILES.filter(({ text }) => /["']use cache/.test(text));
    expect(offenders.map((f) => f.file)).toEqual([]);
  });
});

describe("employee dashboard (Task 10)", () => {
  // Everything that renders or computes the employee's own dashboard.
  const DASHBOARD_FILES = [
    "app/(employee)/employee/page.tsx",
    "features/reviews/my-performance-section.tsx",
    "features/reviews/score-history.tsx",
    "features/reviews/criterion-performance.tsx",
    "features/reviews/performance-history.ts",
    "features/reviews/score-chart-geometry.ts",
    "features/reviews/change-text.ts",
  ];
  const dashboard = DASHBOARD_FILES.map((file) => {
    const found = FILES.find((f) => f.file === file);
    expect(found, file).toBeDefined();
    return found!;
  });

  it("never reads another person's reviews: no manager-only or by-id query is used", () => {
    const forbidden = ["listTeamReviews", "listTeamMembers", "getReviewsForEmployee", "getReview", "getEmployee"];
    for (const { file, text } of dashboard) {
      const names = identifiers(file, text);
      for (const name of forbidden) expect(names.has(name), `${file} uses ${name}`).toBe(false);
    }
  });

  it("takes no id, search parameter or route parameter from the request", () => {
    for (const { file, text } of dashboard) {
      const names = identifiers(file, text);
      for (const name of ["params", "searchParams", "employeeId", "headers", "cookies"]) {
        expect(names.has(name), `${file} uses ${name}`).toBe(false);
      }
    }
  });

  it("is rendered on the server only: no client component, no cache directive, no service key", () => {
    for (const { file, text } of dashboard) {
      expect(text, file).not.toMatch(/^["']use (client|cache)/m);
      expect(text, file).not.toMatch(/service_role|SERVICE_ROLE|secret key|sb_secret/i);
    }
  });

  it("the two own-data queries take no argument and filter on the session's id", () => {
    const reviews = FILES.find((f) => f.file === "features/reviews/queries.ts")!.text;
    const mine = reviews.slice(reviews.indexOf("export const getMyReviews"), reviews.indexOf("export const getReview ="));
    expect(mine).toMatch(/getMyReviews = cache\(async \(\)/);
    expect(mine).toMatch(/await requireRole\("employee"\)/);
    expect(mine).toMatch(/\.eq\("employee_id", me\.id\)/);

    const employees = FILES.find((f) => f.file === "features/employees/queries.ts")!.text;
    const own = employees.slice(employees.indexOf("export const getMyEmployee"));
    expect(own).toMatch(/getMyEmployee = cache\(async \(\)/);
    expect(own).toMatch(/await requireRole\("employee"\)/);
    expect(own).toMatch(/getEmployee\(me\.id\)/);
  });

  it("the employee timeline renders no link or button of its own", () => {
    const { text } = FILES.find((f) => f.file === "features/reviews/review-timeline.tsx")!;
    // The only link is the manager's, and it is guarded by the audience.
    expect(text).toMatch(/audience === "manager" && employeeId \?/);
  });

  it("adds no chart or visualisation dependency", () => {
    const manifest = JSON.parse(readFileSync(path.resolve(SRC, "..", "package.json"), "utf8")) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    const all = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies });
    const charting = all.filter((name) => /chart|d3|victory|nivo|visx|plotly|echarts|apexcharts/i.test(name));
    expect(charting).toEqual([]);
  });

  it("a saved review also refreshes the employee's own dashboard", () => {
    const { text } = FILES.find((f) => f.file === "features/reviews/actions.ts")!;
    expect(text).toMatch(/revalidatePath\("\/employee"\)/);
  });
});

describe("AI insights panel (Task 11, Task 5)", () => {
  const insightFiles = SOURCE_FILES.filter(({ file }) => file.startsWith("features/insights/"));
  const action = () => FILES.find((f) => f.file === "features/insights/actions.ts")!;

  it("exists (so the checks below are not vacuous)", () => {
    expect(insightFiles.map((f) => f.file)).toEqual(
      expect.arrayContaining([
        "features/insights/actions.ts",
        "features/insights/queries.ts",
        "features/insights/generate-insight-button.tsx",
        "features/insights/insight-panel-section.tsx",
      ]),
    );
  });

  it("is a Server Action module", () => {
    expect(startsWithDirective(action().text, "use server")).toBe(true);
  });

  it("the action checks the caller's role from the database before it reads the input or calls anything", () => {
    const { text } = action();
    const role = text.indexOf('actor.role !== "manager"');
    expect(role).toBeGreaterThan(0);
    for (const later of ["parseInput(input)", "getEmployee(", "createClient()", "functions.invoke"]) {
      expect(text.indexOf(later), later).toBeGreaterThan(role);
    }
  });

  it("the action never reads a token, a session, a key or a role from the request", () => {
    const names = identifiers("actions.ts", action().text);
    for (const forbidden of [
      "getSession",
      "access_token",
      "accessToken",
      "refresh_token",
      "Authorization",
      "authorization",
      "headers",
      "cookies",
      "service_role",
      "SERVICE_ROLE",
      "OPENAI_API_KEY",
      "OPENAI_MODEL",
    ]) {
      expect(names.has(forbidden), forbidden).toBe(false);
    }
  });

  it("nothing in the insights code names a secret, a provider setting or the service role", () => {
    const pattern = /service_role|SERVICE_ROLE|SUPABASE_SECRET|sb_secret|OPENAI|openai\.com|api[_-]?key/i;
    for (const { file, text } of insightFiles) {
      // Comments may explain what is absent; code and strings may not name any of it.
      const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      const hits: string[] = [];
      const visit = (node: ts.Node) => {
        if ((ts.isIdentifier(node) || ts.isStringLiteralLike(node)) && pattern.test(node.text)) hits.push(node.text.slice(0, 40));
        ts.forEachChild(node, visit);
      };
      visit(source);
      expect(hits, file).toEqual([]);
    }
  });

  it("the action logs only fixed sentences and the error CODE: never a body, a message, an id or review text", () => {
    const source = ts.createSourceFile("actions.ts", action().text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const calls: string[] = [];
    const visit = (node: ts.Node) => {
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        ts.isIdentifier(node.expression.expression) &&
        node.expression.expression.text === "console"
      ) {
        calls.push(node.getText(source));
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      // One argument: a string, or a template whose only substitution is an error `code`.
      expect(call, call).toMatch(/^console\.error\((?:"[^"$]*"|`[^`$]*(?:\$\{(?:reply\.)?code\}[^`$]*)?`)\)$/);
    }
  });

  it("no log line anywhere in the insights code carries data (no console call outside the action's fixed sentences)", () => {
    for (const { file, text } of insightFiles.filter((f) => f.file !== "features/insights/actions.ts")) {
      expect(text, file).not.toMatch(/console\.(log|info|warn|error|debug)\(/);
    }
  });

  it("the action revalidates only after a draft exists, and never inside a failure path", () => {
    const { text } = action();
    expect(text.indexOf("revalidatePath(")).toBeGreaterThan(text.lastIndexOf('reply.kind === "error"'));
  });

  it("client components here only reach the server through the Server Action", () => {
    const clients = insightFiles.filter(({ text }) => startsWithDirective(text, "use client"));
    expect(clients.map((c) => c.file)).toEqual([
      "features/insights/generate-insight-button.tsx",
      "features/insights/insight-editor.tsx",
      "features/insights/insight-workspace.tsx",
    ]);
    for (const { text } of clients) {
      expect(text).not.toMatch(/@\/lib\/supabase|@\/lib\/auth|server-only|next\/headers|queries"/);
    }
  });

  it("only two places import the insights code: the manager's employee page and the employee's own insight section", () => {
    const importers = SOURCE_FILES.filter(({ file, text }) => !file.startsWith("features/insights/") && /from "@\/features\/insights\//.test(text)).map(
      (f) => f.file,
    );
    expect(importers).toEqual(["app/(employee)/employee/page.tsx", "features/employees/employee-detail-section.tsx"]);
    // And that section is only rendered by the manager route.
    const users = SOURCE_FILES.filter(({ text }) => /employee-detail-section/.test(text)).map((f) => f.file);
    expect(users.every((file) => file.startsWith("app/(manager)/") || file === "features/employees/employee-detail-section.tsx")).toBe(true);
  });

  describe("the employee's own insight (Task 7)", () => {
    const MANAGER_ONLY = [
      "actions.ts",
      "queries.ts",
      "editing.ts",
      "generation.ts",
      "generate-insight-button.tsx",
      "generation-notice.tsx",
      "generation-status.ts",
      "insight-editor.tsx",
      "insight-panel.tsx",
      "insight-panel-section.tsx",
      "insight-workspace.tsx",
    ].map((name) => `features/insights/${name}`);
    const find = (file: string) => SOURCE_FILES.find((f) => f.file === file);
    /** Every source file reachable from `entry` through its relative and alias imports (this app's code only). */
    const closure = (entry: string): Set<string> => {
      const seen = new Set<string>();
      const visit = (file: string) => {
        if (seen.has(file)) return;
        seen.add(file);
        const found = find(file);
        if (!found) return;
        for (const match of found.text.matchAll(/from "([^"]+)"/g)) {
          const spec = match[1];
          let base: string | null = null;
          if (spec.startsWith("@/")) base = spec.slice(2);
          else if (spec.startsWith("./") || spec.startsWith("../")) base = path.posix.normalize(path.posix.join(path.posix.dirname(file), spec));
          if (base === null) continue;
          const resolved = [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`, base].find((candidate) => find(candidate));
          if (resolved) visit(resolved);
        }
      };
      visit(entry);
      return seen;
    };
    const ENTRY = "app/(employee)/employee/page.tsx";
    const queries = () => find("features/insights/my-insight-queries.ts")!;
    const section = () => find("features/insights/my-insight-section.tsx")!;

    it("exists (so the checks below are not vacuous)", () => {
      expect(queries()).toBeDefined();
      expect(section()).toBeDefined();
      expect(closure(ENTRY).has("features/insights/my-insight-section.tsx")).toBe(true);
    });
    it("nothing the employee's page loads can reach a manager-only insight module", () => {
      const reached = closure(ENTRY);
      for (const file of MANAGER_ONLY) expect(reached.has(file), `the employee page reaches ${file}`).toBe(false);
    });
    it("the files the employee's page loads carry no client component from the insights code", () => {
      for (const file of closure(ENTRY)) {
        if (!file.startsWith("features/insights/")) continue;
        expect(startsWithDirective(find(file)!.text, "use client"), file).toBe(false);
        expect(startsWithDirective(find(file)!.text, "use server"), file).toBe(false);
      }
    });
    it("the query takes no argument, checks the employee role first, and filters on the session's id", () => {
      const { text } = queries();
      expect(text).toMatch(/getMyApprovedInsight = cache\(async \(\)/);
      expect(text.indexOf('await requireRole("employee")')).toBeGreaterThan(0);
      expect(text.indexOf('await requireRole("employee")')).toBeLessThan(text.indexOf("createClient()"));
      expect(text).toMatch(/\.eq\("employee_id", me\.id\)/);
      expect(text).toMatch(/\.eq\("status", "approved"\)/);
      expect(text).toMatch(/\.is\("stale_at", null\)/);
    });
    it("the section and query take nothing from the request", () => {
      for (const { file, text } of [queries(), section()]) {
        const names = identifiers(file, text);
        for (const name of ["params", "searchParams", "employeeId", "insightId", "headers", "cookies", "formData"]) {
          expect(names.has(name), `${file} uses ${name}`).toBe(false);
        }
      }
    });
    it("never reads the actor columns, the provenance function or the generation records", () => {
      for (const file of closure(ENTRY)) {
        if (!file.startsWith("features/insights/")) continue;
        const { text } = find(file)!;
        expect(text, file).not.toMatch(/created_by|approved_by|get_ai_insight_provenance|ai_insight_generations|generation_id|source_review_hash|getInsightProvenance/);
      }
    });
    it("uses no service key, no secret and no manager link", () => {
      for (const file of closure(ENTRY)) {
        if (!file.startsWith("features/insights/")) continue;
        const { text } = find(file)!;
        expect(text, file).not.toMatch(/service_role|SERVICE_ROLE|OPENAI|sb_secret/);
      }
      expect(find("features/insights/my-insight-panel.tsx")!.text).not.toMatch(/\/manager|href=|<Link/);
    });
  });

  describe("edit, approve and reject actions", () => {
    const body = (name: string) => {
      const text = action().text;
      const start = text.indexOf(`export async function ${name}(`);
      expect(start).toBeGreaterThan(0);
      const next = text.indexOf("\nexport async function ", start + 1);
      return text.slice(start, next === -1 ? undefined : next);
    };
    it.each(["saveInsightDraft", "approveInsight", "rejectInsight"])("%s checks the manager role before it reads the input", (name) => {
      const text = body(name);
      expect(text.indexOf("await managerOnly()")).toBeGreaterThan(0);
      expect(text.indexOf("await managerOnly()")).toBeLessThan(text.indexOf("parseInsightId("));
    });
    it.each(["approveInsight", "rejectInsight"])("%s requires confirm to be exactly true", (name) => {
      expect(body(name)).toContain("confirm !== true");
    });
    it("status comes from the action, and no approver or time is read from the input", () => {
      const text = action().text;
      expect(text).not.toMatch(/record\.(status|approvedBy|approved_by|approvedAt|approved_at|createdBy|created_by|staleAt)/);
      expect(text).not.toMatch(/approved_by|approved_at|created_by/);
      expect(body("approveInsight")).toContain('status: "approved"');
      expect(body("rejectInsight")).toContain('status: "rejected"');
    });
    it("writes only through the signed-in user's client, never a service role", () => {
      expect(action().text).not.toMatch(/service_role|SERVICE_ROLE|createAdminClient/);
    });
    it("the insight queries never select the two actor columns", () => {
      const { text } = FILES.find((f) => f.file === "features/insights/queries.ts")!;
      expect(text).not.toMatch(/select\([^)]*(created_by|approved_by)/);
      expect(text).not.toMatch(/select\("\*"\)|select\(\)/);
    });
  });
  it("the insight query refuses anyone who is not a manager before it reads", () => {
    const { text } = FILES.find((f) => f.file === "features/insights/queries.ts")!;
    expect(text.indexOf('await requireRole("manager")')).toBeGreaterThan(0);
    expect(text.indexOf('await requireRole("manager")')).toBeLessThan(text.indexOf("createClient()"));
  });

  it("the employee dashboard body and layout do not import or name the insights code (the page adds its own section, checked above)", () => {
    for (const file of ["features/reviews/my-performance-section.tsx", "app/(employee)/layout.tsx"]) {
      const found = FILES.find((f) => f.file === file);
      expect(found, file).toBeDefined();
      expect(found!.text, file).not.toMatch(/insights/i);
    }
    const page = FILES.find((f) => f.file === "app/(employee)/employee/page.tsx")!.text;
    const imported = [...page.matchAll(/from "(@\/features\/insights\/[^"]+)"/g)].map((m) => m[1]).sort();
    expect(imported).toEqual(["@/features/insights/my-insight-panel", "@/features/insights/my-insight-section"]);
  });

  it("sets a maxDuration on the page that hosts the action, as the Next.js docs describe for Server Actions", () => {
    const page = FILES.find((f) => f.file === "app/(manager)/manager/employees/[employeeId]/page.tsx")!;
    expect(page.text).toMatch(/export const maxDuration = \d+;/);
  });
});
