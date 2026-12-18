// Looks for things that must never be committed: credentials, private keys,
// environment files, test artefacts that hold sessions, and data that looks real
// or generated. Used by scripts/check-secrets.mjs (npm run check:secrets) and
// run in CI.
//
// What is scanned: every file Git tracks, plus every untracked file Git would
// add (`git ls-files --cached --others --exclude-standard`), so a mistake is
// caught BEFORE the commit, not after. Ignored files (.env.local, build output,
// Playwright state) are not scanned: they are not committed.
//
// A report names the file, the line and the rule. It never prints the value that
// matched, so a real secret that did slip in is not copied into a CI log.
//
// A safety net, not a boundary. Real protection is not putting secrets in the
// repository at all (see docs/deployment.md, "Where each real value lives").
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/** Files that may be committed although their name looks like an environment file. */
export const ALLOWED_ENV_FILES = new Set([".env.example", "supabase/functions/.env.example"]);

/** A path that must not be committed at all. */
export const FORBIDDEN_PATHS = [
  { id: "env-file", label: "an environment file (only the names-only .env.example files may be committed)", test: (file) => /(^|\/)\.env(\.|$)/.test(file) && !ALLOWED_ENV_FILES.has(file) },
  { id: "signing-key", label: "a Supabase signing key file", test: (file) => /(^|\/)signing_keys[^/]*\.json$/.test(file) },
  { id: "private-key-file", label: "a private key or certificate file", test: (file) => /\.(pem|p12|pfx|key)$/.test(file) },
  { id: "browser-session", label: "saved browser sessions (Playwright auth state)", test: (file) => /^playwright\/\.auth/.test(file) },
  { id: "test-output", label: "test output (traces, reports and logs can hold session data)", test: (file) => /^(test-results|test-results-ai|playwright-report|blob-report)\//.test(file) },
];

/** Content rules. `pattern` is tested against each line. Values are never reported. */
export const CONTENT_RULES = [
  { id: "openai-key", label: "an OpenAI API key", pattern: /\bsk-(?:(?:proj|svcacct|admin)-[A-Za-z0-9_-]{20,}|[A-Za-z0-9]{32,})/, ignoreFake: true },
  { id: "supabase-secret-key", label: "a Supabase secret key", pattern: /\bsb_secret_[A-Za-z0-9_-]{24,}/, ignoreFake: true },
  { id: "jwt", label: "a JSON Web Token (a session, an anon key or a service-role key)", pattern: /\beyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}/ },
  { id: "private-key-block", label: "a private key block", pattern: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/ },
  { id: "github-token", label: "a GitHub token", pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}|\bgithub_pat_[A-Za-z0-9_]{40,}/ },
  { id: "aws-access-key", label: "an AWS access key id", pattern: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/ },
  { id: "database-url-with-password", label: "a database URL with an embedded password", pattern: /postgres(?:ql)?:\/\/[^\s:@/]+:(?!postgres@|\*+@|password@|\$)[^\s@/]{6,}@(?!127\.0\.0\.1|localhost|host\.docker\.internal)[^\s/]+/ },
];

/** Email domains that are reserved for examples, or are Git's own placeholders. */
// Reserved example domains (and their subdomains), the reserved TLDs, Git's own noreply
// addresses, and two placeholder domains the sign-in form and the CLI's template use.
const SAFE_EMAIL_DOMAINS = /^(?:(?:[a-z0-9-]+\.)*example\.(?:com|org|net)|[a-z0-9.-]+\.(?:invalid|test|example|localhost)|(?:users\.)?noreply\.github\.com|company\.com|email\.com|b\.co)$/i;
/** A matched credential that says it is fake ("sb_secret_testvalue_not_a_real_key") is a test value, not a leak. */
const OBVIOUSLY_FAKE = /test|not_?a?_?real|fake|placeholder|example|dummy/i;
const EMAIL = /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)/g;
/** Files that hold other people's addresses on purpose (a lockfile lists package authors). */
const EMAIL_EXEMPT = /(^|\/)package-lock\.json$/;
/** Data-shaped files that must not hold a generated insight. */
const DATA_FILE = /\.(json|jsonl|ndjson|csv|tsv|ya?ml)$/i;
/** Words only a generated insight (not a schema or a test fixture) is made of, together. */
const INSIGHT_SHAPE = ["improvementAreas", "nextMonthGoals"];
/** Binary and generated files are skipped. */
const SKIP = /\.(png|jpe?g|gif|webp|ico|svg|woff2?|ttf|otf|pdf|zip|gz|map)$|(^|\/)package-lock\.json$/i;
const MAX_BYTES = 2 * 1024 * 1024;

/** Every file Git tracks or would add, as repository-relative paths. */
export function listFiles(root) {
  const output = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return [...new Set(output.split("\0").filter(Boolean))].filter((file) => fs.existsSync(path.join(root, file)));
}

/**
 * @param {string} root
 * @param {string[]} [files] defaults to every tracked or addable file
 * @returns {{ filesScanned: number, findings: { file: string, line: number | null, ruleId: string, label: string }[] }}
 */
export function scanRepository(root, files = listFiles(root)) {
  const findings = [];
  let filesScanned = 0;
  for (const file of files) {
    for (const rule of FORBIDDEN_PATHS) {
      if (rule.test(file)) findings.push({ file, line: null, ruleId: rule.id, label: rule.label });
    }
    if (SKIP.test(file)) continue;
    const full = path.join(root, file);
    let stat;
    try {
      stat = fs.statSync(full);
    } catch {
      continue;
    }
    if (!stat.isFile() || stat.size > MAX_BYTES) continue;
    const text = fs.readFileSync(full, "utf8");
    if (text.includes("\0")) continue;
    filesScanned += 1;
    const lines = text.split("\n");
    lines.forEach((line, index) => {
      for (const rule of CONTENT_RULES) {
        const match = rule.pattern.exec(line);
        if (!match) continue;
        if (rule.ignoreFake && OBVIOUSLY_FAKE.test(match[0])) continue;
        findings.push({ file, line: index + 1, ruleId: rule.id, label: rule.label });
      }
      if (!EMAIL_EXEMPT.test(file)) {
        // "user:password@host" in a URL is not an email address (the URL rules above look for real passwords).
        for (const match of line.replace(/:\/\/[^\s/@]+@/g, "://").matchAll(EMAIL)) {
          if (!SAFE_EMAIL_DOMAINS.test(match[1])) findings.push({ file, line: index + 1, ruleId: "real-looking-email", label: "an email address on a real-looking domain (only example.com and similar reserved domains may be committed)" });
        }
      }
    });
    if (DATA_FILE.test(file) && INSIGHT_SHAPE.every((word) => text.includes(word))) {
      findings.push({ file, line: null, ruleId: "generated-insight", label: "a data file shaped like a generated insight (insights are never committed)" });
    }
  }
  // The seed holds synthetic people and reviews only: never an insight or a run.
  for (const file of files.filter((f) => f === "supabase/seed.sql")) {
    const text = fs.readFileSync(path.join(root, file), "utf8");
    if (/insert\s+into\s+public\.ai_insight/i.test(text)) findings.push({ file, line: null, ruleId: "seeded-insight", label: "an insert into the insight tables (the seed must not hold insights)" });
  }
  return { filesScanned, findings };
}

/** The names-only templates must hold no value: every assignment is empty, a placeholder or a documented public demo value. */
export const TEMPLATE_RULES = {
  ".env.example": {
    // NEXT_PUBLIC values are filled in from the local stack; nothing may be pre-filled.
    allowedValues: { NEXT_PUBLIC_SUPABASE_URL: [""], NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: [""], DEMO_LOGIN_ENABLED: [""], DEMO_PASSWORD: [""] },
  },
  "supabase/functions/.env.example": {
    allowedValues: { OPENAI_API_KEY: ["test-key-not-real"], OPENAI_MODEL: ["test-model-not-real"], OPENAI_BASE_URL: ["http://host.docker.internal:54399"] },
  },
};
export function checkTemplates(root) {
  const findings = [];
  for (const [file, rule] of Object.entries(TEMPLATE_RULES)) {
    const full = path.join(root, file);
    if (!fs.existsSync(full)) {
      findings.push({ file, line: null, ruleId: "template-missing", label: "the names-only template is missing" });
      continue;
    }
    fs.readFileSync(full, "utf8").split("\n").forEach((line, index) => {
      const match = /^\s*([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
      if (!match) return;
      const [, name, value] = match;
      const allowed = rule.allowedValues[name];
      if (!allowed) findings.push({ file, line: index + 1, ruleId: "template-unknown-variable", label: "a variable the template does not document" });
      else if (!allowed.includes(value.trim())) findings.push({ file, line: index + 1, ruleId: "template-value", label: "a template value that is not a placeholder" });
    });
  }
  return findings;
}
