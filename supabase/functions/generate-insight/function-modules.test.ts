// @vitest-environment node
//
// Structural guards for the generate-insight function: where secrets may be
// named, where the environment may be read, and the one place that logs. They
// use the TypeScript parser, so comments and prose can not cause a false alarm,
// and they fail if a refactor quietly moves a secret somewhere it should not be.

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));
const MODULES = readdirSync(HERE).filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts")).sort();

function parse(name: string): ts.SourceFile {
  const path = join(HERE, name);
  return ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
}

function walk(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

function strings(file: ts.SourceFile): string[] {
  const found: string[] = [];
  walk(file, (n) => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) found.push(n.text);
    if (ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) found.push(n.text);
  });
  return found;
}

function identifiers(file: ts.SourceFile, name: string): ts.Identifier[] {
  const found: ts.Identifier[] = [];
  walk(file, (n) => {
    if (ts.isIdentifier(n) && n.text === name) found.push(n);
  });
  return found;
}

const SECRET_NAMES = /OPENAI_API_KEY|OPENAI_MODEL|OPENAI_BASE_URL|SUPABASE_SECRET_KEYS|SUPABASE_SERVICE_ROLE_KEY|SUPABASE_PUBLISHABLE_KEYS|SUPABASE_ANON_KEY|SUPABASE_URL/;

describe("the function's modules", () => {
  it("are the ones expected", () => {
    expect(MODULES).toEqual(["config.ts", "handler.ts", "index.ts", "supabase-rest.ts"]);
  });

  it("name an environment variable only in config.ts (which reads them through an injected getter)", () => {
    for (const name of MODULES) {
      const hits = strings(parse(name)).filter((s) => SECRET_NAMES.test(s));
      if (name === "config.ts") expect(hits.length, name).toBeGreaterThan(0);
      else expect(hits, name).toEqual([]);
    }
  });

  it("read the environment (Deno.env) in index.ts only", () => {
    for (const name of MODULES) {
      const file = parse(name);
      const uses: string[] = [];
      walk(file, (n) => {
        if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "Deno") uses.push(`Deno.${n.name.text}`);
        if (ts.isIdentifier(n) && n.text === "process" && !ts.isPropertyAccessExpression(n.parent)) uses.push("process");
      });
      if (name === "index.ts") expect(uses.sort()).toEqual(["Deno.env", "Deno.serve"]);
      else expect(uses, name).toEqual([]);
    }
  });

  it("print only from index.ts, and only one JSON line of the event the handler built", () => {
    for (const name of MODULES) {
      const calls: string[] = [];
      walk(parse(name), (n) => {
        if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && ts.isIdentifier(n.expression.expression) && n.expression.expression.text === "console") {
          calls.push(n.getText());
        }
      });
      if (name === "index.ts") expect(calls).toEqual(["console.log(JSON.stringify(event))"]);
      else expect(calls, name).toEqual([]);
    }
  });

  it("log from exactly one place in the handler, so every log line goes through the typed LogEvent", () => {
    const calls: string[] = [];
    walk(parse("handler.ts"), (n) => {
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "log") calls.push(n.expression.getText());
    });
    expect(calls).toEqual(["deps.log"]);
  });

  it("keep the service-role key inside one declaration in supabase-rest.ts, and nowhere else", () => {
    for (const name of MODULES) {
      const uses = identifiers(parse(name), "secretKey");
      if (name === "config.ts") continue; // reads and returns it to the one caller that builds the client
      if (name === "supabase-rest.ts") {
        expect(uses.length).toBeGreaterThan(0);
        for (const use of uses) {
          // Every use sits inside `const asService = ...` (or the SupabaseConfig type).
          let node: ts.Node | undefined = use;
          let inside = false;
          while (node) {
            if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === "asService") inside = true;
            if (ts.isTypeLiteralNode(node) || ts.isInterfaceDeclaration(node)) inside = true;
            node = node.parent;
          }
          expect(inside, use.parent.getText()).toBe(true);
        }
      } else {
        expect(uses, name).toEqual([]);
      }
    }
  });

  it("pass the OpenAI key to the shared client and nowhere else in the handler", () => {
    // Every READ of the key (`something.apiKey`) must be the value of an `apiKey:`
    // property in an object literal, i.e. a hand-over to the client options.
    const reads: string[] = [];
    walk(parse("handler.ts"), (n) => {
      if (ts.isPropertyAccessExpression(n) && n.name.text === "apiKey") {
        const parent = n.parent;
        const handedOver = ts.isPropertyAssignment(parent) && ts.isIdentifier(parent.name) && parent.name.text === "apiKey" && parent.initializer === n;
        reads.push(handedOver ? "handed to the client" : `other use: ${parent.getText()}`);
      }
    });
    expect(reads).toEqual(["handed to the client"]);
  });

  it("never mention the service-role or secret key in the handler at all", () => {
    const text = readFileSync(join(HERE, "handler.ts"), "utf8");
    expect(text).not.toMatch(/service_role|SERVICE_ROLE|secretKey|SECRET_KEY|sb_secret/);
  });

  it("add no CORS headers: the browser never calls this function, only the Next.js server does", () => {
    for (const name of MODULES) expect(readFileSync(join(HERE, name), "utf8"), name).not.toMatch(/Access-Control-/i);
  });

  it("import only the shared modules and their own siblings", () => {
    for (const name of MODULES) {
      walk(parse(name), (n) => {
        if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier)) {
          expect(n.moduleSpecifier.text, `${name}: ${n.moduleSpecifier.text}`).toMatch(/^(\.\/[a-z-]+\.ts|\.\.\/_shared\/[a-z-]+\.ts)$/);
        }
      });
    }
  });
});
describe("the cost-control numbers live in one file", () => {
  it("are defined in _shared/generation-limits.ts and nowhere else in the function or the shared modules", () => {
    const roots = [join(HERE), join(HERE, "..", "_shared")];
    const defining: string[] = [];
    for (const root of roots) {
      for (const name of readdirSync(root)) {
        if (!name.endsWith(".ts") || name.endsWith(".test.ts")) continue;
        const text = readFileSync(join(root, name), "utf8");
        if (/export const (COOLDOWN_SECONDS|DAILY_CAP|STALE_RUN_SECONDS)\s*=/.test(text)) defining.push(name);
      }
    }
    expect(defining).toEqual(["generation-limits.ts"]);
  });
  it("are 60 seconds, 30 runs a day and 180 seconds", async () => {
    const limits = await import("../_shared/generation-limits.ts");
    expect({ cooldown: limits.COOLDOWN_SECONDS, cap: limits.DAILY_CAP, stale: limits.STALE_RUN_SECONDS }).toEqual({ cooldown: 60, cap: 30, stale: 180 });
  });
});
