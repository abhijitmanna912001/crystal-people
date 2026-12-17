// Analyzes ONE source file and returns cache-boundary violations.
//
// Uses the TypeScript compiler API to parse code, so comments and string
// contents never cause false positives (a comment that says "use cache" is
// not a directive). Pure function: no file system access, easy to test.
//
// What it cannot do (see docs/folder-conventions.md): follow data across
// files, prove that data is user-independent, or understand dynamic code.

import path from "node:path";
import ts from "typescript";

import { defaultPolicy } from "./policy.mjs";

const SERVER_SOURCE_ROOTS = ["src/", "supabase/functions/"];

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function scriptKindFor(relPath) {
  switch (path.posix.extname(relPath)) {
    case ".tsx":
      return ts.ScriptKind.TSX;
    case ".jsx":
      return ts.ScriptKind.JSX;
    case ".js":
    case ".mjs":
    case ".cjs":
      return ts.ScriptKind.JS;
    default:
      return ts.ScriptKind.TS;
  }
}

const isTestFile = (rel) =>
  /\.(test|spec)\.[cm]?[jt]sx?$/.test(rel) || /(^|\/)__tests__\//.test(rel);

/** Code that runs on the server for end users (not tests, not tooling). */
const isServerSource = (rel) =>
  SERVER_SOURCE_ROOTS.some((root) => rel.startsWith(root)) && !isTestFile(rel);

const isNextConfig = (rel) => /^next\.config\.[cm]?[jt]s$/.test(rel);

const matchesAny = (patterns, rel) => patterns.some((p) => p.test(rel));

/** Calls `visit` on every node. Return `false` from `visit` to skip children. */
function walk(node, visit) {
  if (visit(node) === false) return;
  ts.forEachChild(node, (child) => walk(child, visit));
}

/** "@/x" -> "src/x"; "./y" -> path relative to the repo; packages unchanged. */
function resolveSpecifier(specifier, relPath) {
  if (specifier.startsWith("@/")) return `src/${specifier.slice(2)}`;
  if (specifier.startsWith(".")) {
    return path.posix.normalize(path.posix.join(path.posix.dirname(relPath), specifier));
  }
  return specifier;
}

const isProtectedModule = (resolved, policy) =>
  matchesAny(policy.protectedModulePatterns, resolved);

const nameOf = (node) =>
  node.name && (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name))
    ? node.name.text
    : undefined;

/** `obj.name`: the identifier is a property name, not a reference to a binding. */
const isPropertyName = (identifier) =>
  ts.isPropertyAccessExpression(identifier.parent) && identifier.parent.name === identifier;

/**
 * True when an identifier only names a member and does not read a value:
 * `obj.name`, a type member `{ name: string }`, or an object key `{ name: 1 }`.
 */
const isMemberName = (identifier) => {
  const parent = identifier.parent;
  return (
    isPropertyName(identifier) ||
    ((ts.isPropertySignature(parent) || ts.isPropertyAssignment(parent)) && parent.name === identifier)
  );
};

function isInsideImport(node) {
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isImportDeclaration(current)) return true;
  }
  return false;
}

/** Map of local binding name -> where it was imported from (runtime imports). */
function collectImports(sf, relPath) {
  const imports = new Map();
  for (const statement of sf.statements) {
    if (!ts.isImportDeclaration(statement) || !statement.importClause) continue;
    const clause = statement.importClause;
    if (clause.isTypeOnly) continue; // types vanish at runtime
    const specifier = statement.moduleSpecifier.text;
    const resolved = resolveSpecifier(specifier, relPath);

    if (clause.name) {
      imports.set(clause.name.text, { module: specifier, resolved, imported: "default", node: clause });
    }
    const named = clause.namedBindings;
    if (named && ts.isNamespaceImport(named)) {
      imports.set(named.name.text, { module: specifier, resolved, imported: "*", node: named });
    } else if (named) {
      for (const element of named.elements) {
        if (element.isTypeOnly) continue;
        imports.set(element.name.text, {
          module: specifier,
          resolved,
          imported: (element.propertyName ?? element.name).text,
          node: element,
        });
      }
    }
  }
  return imports;
}

/** Every module specifier referenced by import, export-from, require() or import(). */
function moduleReferences(sf) {
  const found = [];
  walk(sf, (node) => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      found.push({ specifier: node.moduleSpecifier.text, node });
    } else if (ts.isCallExpression(node) && node.arguments.length > 0) {
      const [first] = node.arguments;
      const isRequire = ts.isIdentifier(node.expression) && node.expression.text === "require";
      const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
      if ((isRequire || isDynamicImport) && ts.isStringLiteralLike(first)) {
        found.push({ specifier: first.text, node });
      }
    }
  });
  return found;
}

// ---------------------------------------------------------------------------
// Cache scopes: functions or files that start with a "use cache" directive
// ---------------------------------------------------------------------------

const DIRECTIVE = /^use cache(?::\s*([\w-]+))?$/;

/** Leading string-literal statements of a block or file (the directive prologue). */
function directivePrologue(statements) {
  const prologue = [];
  for (const statement of statements) {
    if (ts.isExpressionStatement(statement) && ts.isStringLiteral(statement.expression)) {
      prologue.push(statement);
    } else {
      break;
    }
  }
  return prologue;
}

function findCacheScopes(sf) {
  const scopes = [];
  const consider = (statements, scopeNode, fileLevel) => {
    for (const statement of directivePrologue(statements)) {
      const text = statement.expression.text;
      const match = DIRECTIVE.exec(text);
      if (!match) continue; // e.g. "use client" or "use server"
      const variant = match[1];
      const kind =
        variant === undefined ? "shared" : variant === "private" || variant === "remote" ? variant : "unknown";
      scopes.push({ kind, text, directive: statement, node: scopeNode, fileLevel });
    }
  };

  consider(sf.statements, sf, true);
  walk(sf, (node) => {
    const isFunctionLike =
      ts.isFunctionDeclaration(node) ||
      ts.isFunctionExpression(node) ||
      ts.isArrowFunction(node) ||
      ts.isMethodDeclaration(node) ||
      ts.isGetAccessorDeclaration(node) ||
      ts.isSetAccessorDeclaration(node) ||
      ts.isConstructorDeclaration(node);
    if (isFunctionLike && node.body && ts.isBlock(node.body)) {
      consider(node.body.statements, node, false);
    }
  });
  return scopes;
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/**
 * @param {string} text         Source code.
 * @param {string} relPath      Repo-relative posix path (decides which rules apply).
 * @param {typeof defaultPolicy} policy
 * @returns {Array<{ruleId:string, severity:'error'|'warning', file:string,
 *                  line:number, column:number, message:string, hint:string}>}
 */
export function analyzeSource(text, relPath, policy = defaultPolicy) {
  // A leading byte order mark (U+FEFF) is not part of the code. The parser
  // would count it as a character and shift every column on line 1 by one, so
  // it is removed first. Editors do not show it either.
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const sf = ts.createSourceFile(relPath, source, ts.ScriptTarget.Latest, true, scriptKindFor(relPath));
  const violations = [];

  const reportAt = (position, ruleId, message, hint, severity = "error") => {
    const { line, character } = sf.getLineAndCharacterOfPosition(position);
    violations.push({
      ruleId,
      severity,
      file: relPath,
      line: line + 1,
      column: character + 1,
      message,
      hint,
    });
  };
  const report = (node, ruleId, message, hint, severity = "error") =>
    reportAt(node.getStart(sf), ruleId, message, hint, severity);

  const ctx = {
    sf,
    relPath,
    policy,
    report,
    reportAt,
    imports: collectImports(sf, relPath),
    scopes: findCacheScopes(sf),
  };

  checkSyntax(ctx);
  checkDirectives(ctx);
  checkUnstableCache(ctx);
  checkCacheApiImports(ctx);
  for (const scope of ctx.scopes) checkScopeContents(ctx, scope);
  checkSegmentConfig(ctx);

  if (isServerSource(relPath) || isNextConfig(relPath)) checkCacheControlStrings(ctx);
  if (isServerSource(relPath)) {
    checkCacheLibraries(ctx);
    checkModuleLevelCaches(ctx);
  }
  if (relPath.startsWith("src/") && !isTestFile(relPath)) checkFetchOptions(ctx);
  if (isNextConfig(relPath)) checkNextConfig(ctx);

  // Nested cache scopes can reach the same node twice. The two messages then
  // differ only in which enclosing scope they name, so the finding is keyed by
  // rule, severity and location. The first (outermost scope) report is kept.
  // Severity is part of the key so that a warning can never shadow an error
  // that lands on the same rule and position, whatever order they are emitted.
  const unique = new Map();
  for (const v of violations) {
    const key = `${v.ruleId}|${v.severity}|${v.line}|${v.column}`;
    if (!unique.has(key)) unique.set(key, v);
  }

  return [...unique.values()].sort(
    (a, b) => a.line - b.line || a.column - b.column || a.ruleId.localeCompare(b.ruleId),
  );
}

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

/**
 * parse-error: a file that does not parse cannot be checked reliably. The
 * parser recovers from many mistakes, but an unterminated comment, template
 * literal or JSX element can swallow the rest of the file, including a real
 * violation. So any syntax error is a failure, never a clean pass.
 *
 * Uses only the public syntactic diagnostics API. It performs no type
 * checking, reads no other files and needs no lib files.
 */
function checkSyntax({ sf, reportAt }) {
  const host = {
    // Only the file under analysis is ever requested (noResolve, noLib).
    getSourceFile: () => sf,
    getDefaultLibFileName: () => "lib.d.ts",
    writeFile() {},
    getCurrentDirectory: () => "/",
    getCanonicalFileName: (name) => name,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
    fileExists: () => true,
    readFile: () => undefined,
  };
  const program = ts.createProgram(
    [sf.fileName],
    { noLib: true, noResolve: true, allowJs: true, jsx: ts.JsxEmit.Preserve },
    host,
  );

  for (const diagnostic of program.getSyntacticDiagnostics(sf)) {
    reportAt(
      diagnostic.start ?? 0,
      "parse-error",
      `Syntax error TS${diagnostic.code}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")}`,
      "Fix the syntax error. A file that does not parse cannot be checked reliably, so the check fails instead of guessing.",
    );
  }
}

/** use-cache-directive: every directive must be explicitly approved. */
function checkDirectives({ scopes, relPath, policy, report }) {
  for (const scope of scopes) {
    const label = `\`"${scope.text}"\``;
    if (scope.kind === "remote") {
      report(
        scope.directive,
        "use-cache-directive",
        `${label} stores results in a shared persistent cache and is never approved.`,
        "Read the data at request time inside <Suspense>. There is no allow-list for `use cache: remote`.",
      );
    } else if (scope.kind === "private") {
      if (!matchesAny(policy.privateCacheAllowedIn, relPath)) {
        report(
          scope.directive,
          "use-cache-directive",
          `${label} is not approved for this file. Private caching is deferred until navigation is measured and isolation tests prove it safe.`,
          "Read the data at request time instead. To approve it, add the file to privateCacheAllowedIn in scripts/cache-boundaries/policy.mjs.",
        );
      }
    } else if (scope.kind === "unknown") {
      report(
        scope.directive,
        "use-cache-directive",
        `${label} is an unrecognized cache directive variant.`,
        "Use only variants the policy knows about, or remove the directive.",
      );
    } else if (!matchesAny(policy.sharedCacheAllowedIn, relPath)) {
      report(
        scope.directive,
        "use-cache-directive",
        `Shared ${label} scopes are not approved. The strict initial policy allows no result to be cached across users.`,
        "Fetch at request time inside <Suspense> (use React cache() only for per-request dedupe). To approve user-independent caching, add its directory to sharedCacheAllowedIn in scripts/cache-boundaries/policy.mjs.",
      );
    }
  }
}

/** unstable-cache: forbidden everywhere, no allow-list. */
function checkUnstableCache({ sf, report }) {
  walk(sf, (node) => {
    if (ts.isIdentifier(node) && node.text === "unstable_cache") {
      report(
        node,
        "unstable-cache",
        "`unstable_cache` persists results across requests and deployments and cannot be proven user-independent.",
        "Remove it and read the data at request time. Use React cache() for per-request dedupe.",
      );
    }
  });
}

/** cache-api-outside-approved-scope: cacheLife/cacheTag outside an approved file. */
function checkCacheApiImports({ imports, relPath, policy, report }) {
  const approvedHere =
    matchesAny(policy.sharedCacheAllowedIn, relPath) || matchesAny(policy.privateCacheAllowedIn, relPath);
  if (approvedHere) return;
  for (const [local, binding] of imports) {
    if (binding.module === "next/cache" && policy.cacheScopeApis.includes(binding.imported)) {
      report(
        binding.node,
        "cache-api-outside-approved-scope",
        `\`${local}\` only works inside a cache scope, and no cache scope is approved for this file.`,
        "Remove the import. If this file should hold an approved cache scope, add it to the allow-lists in scripts/cache-boundaries/policy.mjs.",
      );
    }
  }
}

function checkScopeContents(ctx, scope) {
  const { relPath, policy } = ctx;

  if (scope.kind === "private") {
    // Private scopes may read cookies and user data; they only need a lifetime.
    if (matchesAny(policy.privateCacheAllowedIn, relPath)) requireCacheLife(ctx, scope);
    return;
  }

  // Shared (and remote/unknown) scopes: nothing request- or user-specific.
  const directiveLine = ctx.sf.getLineAndCharacterOfPosition(scope.directive.getStart(ctx.sf)).line + 1;
  const where = `shared \`"${scope.text}"\` scope (line ${directiveLine})`;
  checkRequestApis(ctx, scope, where);
  checkProtectedData(ctx, scope, where);
  if (scope.kind === "shared" && matchesAny(policy.sharedCacheAllowedIn, relPath)) {
    requireCacheLife(ctx, scope);
  }
}

/** cache-scope-request-api: cookies(), headers(), connection(), searchParams. */
function checkRequestApis({ imports, policy, report }, scope, where) {
  const hint =
    "Read request values outside the cache scope and pass only user-independent values in as arguments. Authenticated data must stay request-time.";

  walk(scope.node, (node) => {
    if (ts.isImportDeclaration(node)) {
      if (scope.fileLevel && policy.requestApis[node.moduleSpecifier.text]) {
        report(node, "cache-scope-request-api", `Request API module "${node.moduleSpecifier.text}" imported inside a ${where}.`, hint);
      }
      return false;
    }

    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      let api;
      if (ts.isIdentifier(callee)) {
        const binding = imports.get(callee.text);
        if (binding && policy.requestApis[binding.module]?.includes(binding.imported)) api = binding.imported;
      } else if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression)) {
        const binding = imports.get(callee.expression.text);
        if (binding?.imported === "*" && policy.requestApis[binding.module]?.includes(callee.name.text)) {
          api = callee.name.text;
        }
      }
      if (api) {
        report(node, "cache-scope-request-api", `\`${api}()\` is request-specific and must not be used inside a ${where}.`, hint);
      }
    }

    if (ts.isIdentifier(node) && policy.requestParamNames.includes(node.text) && !isMemberName(node)) {
      report(node, "cache-scope-request-api", `\`${node.text}\` is request-specific and must not be used inside a ${where}.`, hint);
    }
  });
}

/** cache-scope-protected-data: Supabase, auth, tokens, user ids, RLS tables. */
function checkProtectedData({ imports, relPath, policy, report }, scope, where) {
  const hint =
    "Fetch protected data at request time under the user's Supabase session. A cache hit never reaches Postgres, so RLS cannot protect it.";
  const reportedBindings = new Set();
  const reportedModules = new Set();

  walk(scope.node, (node) => {
    if (ts.isImportDeclaration(node)) {
      const specifier = node.moduleSpecifier.text;
      if (scope.fileLevel && !node.importClause?.isTypeOnly && isProtectedModule(resolveSpecifier(specifier, relPath), policy)) {
        reportedModules.add(specifier);
        report(node, "cache-scope-protected-data", `Protected module "${specifier}" imported inside a ${where}.`, hint);
      }
      return false;
    }

    if (ts.isIdentifier(node) && !isInsideImport(node)) {
      const binding = imports.get(node.text);
      if (binding && !isPropertyName(node) && isProtectedModule(binding.resolved, policy)) {
        if (!reportedModules.has(binding.module) && !reportedBindings.has(node.text)) {
          reportedBindings.add(node.text);
          report(node, "cache-scope-protected-data", `\`${node.text}\` comes from protected module "${binding.module}" and is used inside a ${where}.`, hint);
        }
        return;
      }
      if (policy.protectedIdentifiers.test(node.text)) {
        report(node, "cache-scope-protected-data", `\`${node.text}\` looks like a token, session or user-specific value inside a ${where}.`, hint);
      }
    }

    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const method = node.expression.name.text;
      const [first] = node.arguments;
      if (method === "from" && first && ts.isStringLiteralLike(first) && policy.protectedTables.includes(first.text)) {
        report(node, "cache-scope-protected-data", `Query of RLS-protected table "${first.text}" inside a ${where}.`, hint);
      } else if (method === "rpc") {
        report(node, "cache-scope-protected-data", `Database RPC call inside a ${where}.`, hint);
      }
    }
  });
}

/** cache-scope-missing-cachelife: approved scopes must state their lifetime. */
function requireCacheLife({ report }, scope) {
  let found = false;
  walk(scope.node, (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      /^(unstable_)?cacheLife$/.test(node.expression.text)
    ) {
      found = true;
    }
  });
  if (!found) {
    report(
      scope.directive,
      "cache-scope-missing-cachelife",
      "This approved cache scope does not call cacheLife(), so it silently uses the `default` profile.",
      "Call cacheLife() with an explicit profile inside the scope.",
    );
  }
}

/** segment-config: unsupported route segment options in route files. */
function checkSegmentConfig({ sf, relPath, policy, report }) {
  const isRouteFile =
    relPath.startsWith("src/app/") &&
    /^(page|layout|template|default|route|loading|error|not-found|global-error)\.[cm]?[jt]sx?$/.test(path.posix.basename(relPath));
  if (!isRouteFile) return;

  for (const statement of sf.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    if (!statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name) && policy.segmentConfigNames.includes(declaration.name.text)) {
        report(
          declaration,
          "segment-config",
          `\`export const ${declaration.name.text}\` is a route segment config that Cache Components does not support.`,
          "Remove it. Structure the route with <Suspense> boundaries instead.",
        );
      }
    }
  }
}

/** fetch-cache-option: fetch() options that persist responses. */
function checkFetchOptions({ sf, policy, report }) {
  walk(sf, (node) => {
    if (!ts.isCallExpression(node) || !ts.isIdentifier(node.expression) || node.expression.text !== "fetch") return;
    const options = node.arguments[1];
    if (!options || !ts.isObjectLiteralExpression(options)) return;

    for (const property of options.properties) {
      if (!ts.isPropertyAssignment(property)) continue;
      const name = nameOf(property);
      const isPersistentCache =
        name === "cache" &&
        ts.isStringLiteralLike(property.initializer) &&
        policy.persistentFetchCacheValues.includes(property.initializer.text);
      if (isPersistentCache || name === "next") {
        report(
          property,
          "fetch-cache-option",
          `\`fetch\` option \`${name}\` enables persistent or tagged response caching outside the approved policy.`,
          "Remove it. Fetch at request time; cache nothing across users.",
        );
      }
    }
  });
}

/** cache-library: server-side caching packages. */
function checkCacheLibraries({ sf, policy, report }) {
  for (const { specifier, node } of moduleReferences(sf)) {
    const library = policy.cacheLibraries.find((name) => specifier === name || specifier.startsWith(`${name}/`));
    if (library) {
      report(
        node,
        "cache-library",
        `\`${library}\` adds a caching mechanism that bypasses the approved policy.`,
        "Remove it. If a cache is genuinely needed, get it approved and add the rule exception to scripts/cache-boundaries/policy.mjs.",
      );
    }
  }
}

/** module-level-cache: in-process caches survive between requests and users. */
function checkModuleLevelCaches({ sf, policy, report }) {
  const isMutableContainer = (expression) => {
    let node = expression;
    while (node && (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node))) {
      node = node.expression;
    }
    if (!node) return false;
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression)) {
      return ["Map", "WeakMap", "Set", "WeakSet"].includes(node.expression.text);
    }
    if (ts.isObjectLiteralExpression(node)) return node.properties.length === 0;
    if (ts.isArrayLiteralExpression(node)) return node.elements.length === 0;
    return (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.getText(sf) === "Object.create"
    );
  };

  for (const statement of sf.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (
        ts.isIdentifier(declaration.name) &&
        policy.moduleCacheNamePattern.test(declaration.name.text) &&
        declaration.initializer &&
        isMutableContainer(declaration.initializer)
      ) {
        report(
          declaration,
          "module-level-cache",
          `\`${declaration.name.text}\` is a module-level container that works as an in-process cache shared by every request on this instance.`,
          "Remove it. Use React cache() for per-request dedupe, which is scoped to a single request.",
        );
      }
    }
  }
}

/** public-cache-header: CDN/shared caching header values in string literals. */
function checkCacheControlStrings({ sf, policy, report }) {
  walk(sf, (node) => {
    if (ts.isStringLiteralLike(node) && policy.publicCacheControlPattern.test(node.text)) {
      report(
        node,
        "public-cache-header",
        "This string looks like a shared/CDN caching header (s-maxage, stale-while-revalidate or public with max-age).",
        "Authenticated responses must not be cacheable by shared caches. Use `private, no-store` or leave the default.",
      );
    }
  });
}

// ---------------------------------------------------------------------------
// next.config: validated from the exported object only
// ---------------------------------------------------------------------------

/** Strips parentheses, `as`, `satisfies` and `<T>` casts: `{...} satisfies X` -> `{...}`. */
function unwrapExpression(expression) {
  let node = expression;
  while (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isTypeAssertionExpression(node)
  ) {
    node = node.expression;
  }
  return node;
}

/**
 * Finds the object literal that `export default` / `module.exports` points
 * at: either written inline, or a top-level `const` initialised with one.
 * Anything else (a wrapper call, a function, an import, a `let`) cannot be
 * read statically, so a problem is returned instead of a guess.
 */
function resolveConfigObject(sf) {
  const exportForms = [];
  for (const statement of sf.statements) {
    if (ts.isExportAssignment(statement) && !statement.isExportEquals) {
      exportForms.push({ statement, expression: statement.expression });
    } else if (
      ts.isExpressionStatement(statement) &&
      ts.isBinaryExpression(statement.expression) &&
      statement.expression.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      statement.expression.left.getText(sf) === "module.exports"
    ) {
      exportForms.push({ statement, expression: statement.expression.right });
    }
  }
  if (exportForms.length === 0) {
    return { problem: "no `export default` or `module.exports` was found", node: sf };
  }
  // Never pick "whichever export comes last": with competing exports the
  // config that Next.js actually loads cannot be determined from the text.
  if (exportForms.length > 1) {
    return {
      problem: `it has ${exportForms.length} export forms (\`export default\` and/or \`module.exports\`), so the config Next.js loads cannot be determined`,
      node: exportForms[1].statement,
    };
  }
  const exported = exportForms[0].expression;

  let expression = unwrapExpression(exported);
  if (ts.isIdentifier(expression)) {
    const name = expression.text;
    let declaration;
    let isConst = false;
    for (const statement of sf.statements) {
      if (!ts.isVariableStatement(statement)) continue;
      for (const candidate of statement.declarationList.declarations) {
        if (ts.isIdentifier(candidate.name) && candidate.name.text === name) {
          declaration = candidate;
          isConst = (statement.declarationList.flags & ts.NodeFlags.Const) !== 0;
        }
      }
    }
    if (!declaration || !isConst || !declaration.initializer) {
      return {
        problem: `\`${name}\` is not a top-level \`const\` with an initializer in this file (imported, \`let\` or declared elsewhere)`,
        node: exported,
      };
    }
    expression = unwrapExpression(declaration.initializer);
  }

  if (!ts.isObjectLiteralExpression(expression)) {
    return {
      problem: "the exported config is not a plain object literal (for example a wrapper call or a function)",
      node: exported,
    };
  }
  return { object: expression };
}

/** Reads an object literal's members by name; refuses spreads and computed names. */
function readMembers(object) {
  const members = new Map();
  for (const member of object.properties) {
    if (ts.isSpreadAssignment(member)) {
      return { problem: "contains a spread (`...`) whose contents cannot be read", node: member };
    }
    if (member.name && ts.isComputedPropertyName(member.name)) {
      return { problem: "contains a computed property name", node: member };
    }
    const name = nameOf(member);
    if (name !== undefined) members.set(name, member); // last one wins, like JavaScript
  }
  return { members };
}

const isLiteralTrue = (member) =>
  member !== undefined &&
  ts.isPropertyAssignment(member) &&
  unwrapExpression(member.initializer).kind === ts.SyntaxKind.TrueKeyword;

/**
 * next-config: Cache Components must be on and persistent cache options off.
 * Only the exported object's own top-level members (and the members directly
 * inside its `experimental` object) are inspected. Unrelated nested objects
 * are ignored, and a config that cannot be read fails with an explicit error.
 */
function checkNextConfig({ sf, policy, report }) {
  const unverifiable = (node, reason) =>
    report(
      node,
      "next-config-unverifiable",
      `The Next.js config cannot be statically verified: ${reason}.`,
      "Export a plain object literal (or a top-level const initialised with one) and write `cacheComponents: true` directly in it, so the cache policy can be checked.",
    );

  const resolved = resolveConfigObject(sf);
  if (resolved.problem) return unverifiable(resolved.node, resolved.problem);

  const top = readMembers(resolved.object);
  if (top.problem) return unverifiable(top.node, `the top-level config ${top.problem}`);

  let experimental = new Map();
  const experimentalMember = top.members.get("experimental");
  if (experimentalMember) {
    const value = ts.isPropertyAssignment(experimentalMember)
      ? unwrapExpression(experimentalMember.initializer)
      : undefined;
    if (!value || !ts.isObjectLiteralExpression(value)) {
      return unverifiable(experimentalMember, "`experimental` is not an object literal");
    }
    const read = readMembers(value);
    if (read.problem) return unverifiable(read.node, `\`experimental\` ${read.problem}`);
    experimental = read.members;
  }

  for (const [prefix, members] of [["", top.members], ["experimental.", experimental]]) {
    for (const [name, node] of members) {
      if (policy.forbiddenConfigOptions.includes(name)) {
        report(
          node,
          "next-config",
          `\`${prefix}${name}\` adds persistent or client-side cache behaviour that is not approved.`,
          "Remove it from next.config. Approve it in scripts/cache-boundaries/policy.mjs first.",
        );
      }
    }
  }

  // The legacy location is rejected outright: Next.js still honours it (with
  // a warning), but it is not the approved configuration, and a second value
  // next to the top-level one would be ambiguous.
  const legacy = experimental.get("cacheComponents");
  if (legacy) {
    report(
      legacy,
      "next-config",
      "`experimental.cacheComponents` is the legacy location and is not accepted as proof of the approved configuration.",
      "Remove it and set `cacheComponents: true` at the top level of the config.",
    );
  }

  const cacheComponents = top.members.get("cacheComponents");
  if (!isLiteralTrue(cacheComponents)) {
    report(
      cacheComponents ?? resolved.object,
      "next-config",
      cacheComponents
        ? "`cacheComponents` must be the literal `true` at the top level (not false, a variable, a shorthand or an expression)."
        : "`cacheComponents: true` is required at the top level of the config by the approved architecture.",
      "Write `cacheComponents: true` directly in the exported config object.",
    );
  }

  const partialPrefetching = top.members.get("partialPrefetching");
  if (!isLiteralTrue(partialPrefetching)) {
    report(
      partialPrefetching ?? resolved.object,
      "next-config",
      "`partialPrefetching: true` is approved whenever the installed Next.js version supports it.",
      "Enable it, or ignore this warning if the installed Next.js version does not support it.",
      "warning",
    );
  }
}
