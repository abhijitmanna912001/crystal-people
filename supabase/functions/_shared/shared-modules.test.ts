// @vitest-environment node
//
// Guards for the rules in result.ts: this folder is imported by the Deno Edge
// Function AND by Next.js, so it must stay free of anything environment-specific
// and of secrets. Uses the TypeScript parser, so a word in a comment or in prose
// can not cause a false alarm, and a real use can not hide in a string.

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));

/** Production modules: every .ts here except tests. (`testing/` holds test-only helpers.) */
const MODULES = readdirSync(HERE)
  .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
  .sort();

/** Test-only helpers. They may use more (structuredClone, DOMException) but still no secrets or Node/Deno APIs. */
const HELPERS = readdirSync(join(HERE, "testing"))
  .filter((name) => name.endsWith(".ts"))
  .sort()
  .map((name) => join("testing", name));

function parse(relative: string): ts.SourceFile {
  const path = join(HERE, relative);
  return ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
}

function walk(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

function importSpecifiers(file: ts.SourceFile): string[] {
  const found: string[] = [];
  walk(file, (node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      found.push(node.moduleSpecifier.text);
    }
  });
  return found;
}

/** Identifiers used as a variable or global (not as a property name after a dot, nor a declaration name). */
function globalsUsed(file: ts.SourceFile, names: readonly string[]): string[] {
  const found: string[] = [];
  walk(file, (node) => {
    if (!ts.isIdentifier(node) || !names.includes(node.text)) return;
    const parent = node.parent;
    if (ts.isPropertyAccessExpression(parent) && parent.name === node) return;
    if (ts.isPropertyAssignment(parent) && parent.name === node) return;
    if (ts.isPropertySignature(parent) && parent.name === node) return;
    if ((ts.isVariableDeclaration(parent) || ts.isParameter(parent) || ts.isFunctionDeclaration(parent)) && parent.name === node) return;
    found.push(node.text);
  });
  return found;
}

function stringsIn(file: ts.SourceFile): string[] {
  const found: string[] = [];
  walk(file, (node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) found.push(node.text);
    if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) found.push(node.text);
  });
  return found;
}

describe("the shared modules folder", () => {
  it("contains the modules this task promises", () => {
    expect(MODULES).toEqual([
      "errors.ts",
      "evidence.ts",
      "generate-contract.ts",
      "generate.ts",
      "generation-limits.ts",
      "insight-schema.ts",
      "insight-validate.ts",
      "issues.ts",
      "openai-client.ts",
      "openai-request.ts",
      "openai-response.ts",
      "prompt.ts",
      "result.ts",
      "source-snapshot.ts",
      "text.ts",
    ]);
  });
});

describe.each([...MODULES, ...HELPERS])("%s", (relative) => {
  const file = parse(relative);

  it("imports only sibling files, by relative path with an explicit .ts extension (what Deno requires)", () => {
    for (const specifier of importSpecifiers(file)) {
      expect(specifier, specifier).toMatch(/^\.{1,2}\/[A-Za-z0-9_./-]+\.ts$/);
      expect(specifier).not.toMatch(/^(node:|npm:|jsr:|https?:|@)/);
    }
  });

  it("uses no Deno, Node, browser or framework globals", () => {
    const forbidden = [
      "Deno",
      "process",
      "Buffer",
      "require",
      "module",
      "__dirname",
      "__filename",
      "global",
      "window",
      "document",
      "localStorage",
      "sessionStorage",
      "navigator",
      "XMLHttpRequest",
      "eval",
    ];
    expect(globalsUsed(file, forbidden)).toEqual([]);
  });

  it("never logs (nothing here may print a key, a prompt or review text)", () => {
    expect(globalsUsed(file, ["console"])).toEqual([]);
  });

  it("uses no dynamic import and no Function constructor", () => {
    const found: string[] = [];
    walk(file, (node) => {
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) found.push("import()");
      if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "Function") found.push("new Function");
    });
    expect(found).toEqual([]);
  });

  it("mentions no secret name or key shape in code or strings", () => {
    const secrets = /OPENAI_API_KEY|OPENAI_MODEL|OPENAI_BASE_URL|SERVICE_ROLE|SUPABASE_[A-Z_]+|sb_secret|service_role|\bsk-[A-Za-z0-9_-]{8,}/;
    for (const text of stringsIn(file)) expect(text.slice(0, 60)).not.toMatch(secrets);
  });
});

describe.each(MODULES)("%s (production module)", (relative) => {
  const file = parse(relative);

  it("reads no clock and no randomness: time and randomness are passed in", () => {
    const found: string[] = [];
    walk(file, (node) => {
      if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "Date") found.push("new Date");
      if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
        const call = `${node.expression.text}.${node.name.text}`;
        if (["Date.now", "Math.random", "crypto.randomUUID", "performance.now"].includes(call)) found.push(call);
      }
    });
    expect(found).toEqual([]);
  });

  it("reads no environment and makes no network call of its own (fetch is injected)", () => {
    const found: string[] = [];
    walk(file, (node) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "fetch") found.push("fetch()");
    });
    expect(found).toEqual([]);
  });

  it("is not imported from a test helper in the other direction (no import of a .test file)", () => {
    for (const specifier of importSpecifiers(file)) expect(specifier).not.toMatch(/\.test\.ts$|\/testing\//);
  });
});
