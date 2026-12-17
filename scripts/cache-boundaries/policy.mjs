// Cache boundary policy for Crystal People.
//
// This file is the single place that says what is approved, what is
// forbidden and what is not scanned. analyze.mjs only implements the checks.
// To approve a new kind of caching, change this file in a reviewed commit.
//
// Reminder: this script is an additional safeguard. The real security
// boundaries are Postgres RLS and server-side authorization. A static check
// cannot prove that data is user-independent.

/** File extensions that are parsed as code. */
export const SCANNED_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
]);

/**
 * Everything is scanned EXCEPT the entries below. A deny-list (not an
 * allow-list of source folders) means a newly created directory is scanned
 * automatically instead of being silently ignored.
 *
 * `name` matches a directory name at any depth.
 * `path` matches a repo-relative directory (and everything below it).
 */
export const EXCLUDED = [
  { name: "node_modules", reason: "third-party packages" },
  { name: ".git", reason: "version-control data" },
  { path: ".next", reason: "Next.js build output" },
  { path: "out", reason: "static export output" },
  { path: "build", reason: "build output" },
  { path: "coverage", reason: "coverage reports" },
  { path: "test-results", reason: "Playwright output" },
  { path: "playwright-report", reason: "Playwright report" },
  { path: "blob-report", reason: "Playwright report" },
  { path: "playwright/.cache", reason: "Playwright cache" },
  { path: ".vercel", reason: "Vercel local state" },
  { path: "public", reason: "static assets served as-is; never executed by Next.js" },
  {
    path: "scripts/cache-boundaries/__fixtures__",
    reason: "intentionally unsafe samples used by this script's own tests",
  },
];

export const defaultPolicy = {
  // ---- Approvals ---------------------------------------------------------
  // STRICT INITIAL POLICY: both lists are empty, so every `use cache`
  // directive is an error. Our data is read with the user's own Supabase JWT
  // under RLS, and nothing user-specific may be shared between requests.
  //
  // To approve user-independent shared caching later, add a RegExp matching
  // repo-relative paths, e.g. /^src\/lib\/cached\//, in a reviewed commit.
  sharedCacheAllowedIn: [],
  // To approve `use cache: private` later (only after measurements and
  // isolation tests), e.g. /^src\/features\/[^/]+\/cached\.ts$/.
  privateCacheAllowedIn: [],
  // `use cache: remote` has no allow-list. It is never approved.

  // ---- What must never enter a shared cache scope ------------------------
  // Request-specific APIs, by the module they are imported from.
  requestApis: {
    "next/headers": ["cookies", "headers"],
    "next/server": ["connection"],
  },
  // Request data passed in as a parameter.
  requestParamNames: ["searchParams"],

  // Modules that read protected data or identity (repo-relative or package).
  protectedModulePatterns: [
    /^@supabase\//,
    /^src\/lib\/(supabase|auth)(\/|$)/,
    /^src\/features\/[^/]+\/(queries|actions)(\/|\.|$)/,
  ],
  // Identifier names that mean tokens, sessions or user-specific values.
  protectedIdentifiers:
    /^(access_?token|refresh_?token|jwt|session|getSession|getClaims|getUser|user_?id|employee_?id|auth_?user_?id|email)$/i,
  // Tables whose rows are RLS-protected.
  protectedTables: ["employees", "performance_reviews", "ai_insights"],

  // ---- Other caching mechanisms that would bypass the policy -------------
  // Cache lifetime APIs: only meaningful inside a cache scope.
  cacheScopeApis: ["cacheLife", "cacheTag", "unstable_cacheLife", "unstable_cacheTag"],
  // Server-side caching libraries (package names).
  cacheLibraries: [
    "lru-cache",
    "quick-lru",
    "node-cache",
    "memory-cache",
    "cache-manager",
    "memoizee",
    "keyv",
    "redis",
    "ioredis",
    "@upstash/redis",
    "@vercel/kv",
  ],
  // Route segment config exports that Cache Components does not support or
  // that Next.js 16 deprecates (per the bundled "Migrating to Cache
  // Components" guide). Supported options such as maxDuration, prefetch,
  // instant, ensureStatic, generateStaticParams and metadata are NOT listed.
  segmentConfigNames: [
    "dynamic",
    "revalidate",
    "fetchCache",
    "runtime",
    "experimental_ppr",
    "dynamicParams", // not supported with Cache Components
    "preferredRegion", // deprecated
  ],
  // `fetch` options `cache:` values that persist responses.
  persistentFetchCacheValues: ["force-cache", "only-if-cached"],
  // Names of module-level variables that look like an in-process cache.
  moduleCacheNamePattern: /cache|memo/i,
  // String values that look like CDN/shared caching headers.
  publicCacheControlPattern:
    /\bs-maxage\s*=|\bstale-while-revalidate\s*=|\bpublic\s*,[^"'`]*max-age/i,

  // ---- next.config.* ------------------------------------------------------
  // Options that add persistent or client-side cache behaviour.
  forbiddenConfigOptions: ["cacheHandler", "cacheHandlers", "staleTimes", "useCache", "dynamicIO"],
};
