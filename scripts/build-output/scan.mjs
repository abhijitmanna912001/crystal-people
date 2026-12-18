// Scans the production build for things that must never ship to a browser or
// sit in a prerendered page. Used by scripts/check-build-output.mjs.
//
// What is scanned: the files a visitor can receive without signing in.
//   .next/static      the JavaScript and CSS the browser downloads
//   .next/server/app  the prerendered HTML and the framework data for each page
// What is NOT scanned: server code (.next/server/chunks). It legitimately holds
// the two demo-login email addresses and library text, and is never sent anywhere.
//
// This is a safety net, not a boundary. Postgres RLS and the server-side checks
// are the real protection (see docs/folder-conventions.md).

import fs from "node:fs";
import path from "node:path";

/** Build folders that are visible to visitors, relative to the repository root. */
export const SCANNED_DIRECTORIES = [".next/static", ".next/server/app"];

/**
 * Each rule has a label (all a report ever shows) and a pattern. A report never
 * prints what matched: if a real secret did leak, the log must not repeat it.
 */
export const RULES = [
  {
    id: "synthetic-feedback-text",
    label: "synthetic review feedback text (the invented dataset)",
    pattern:
      /placeholder text for the synthetic demo|Notes from this month's review|Summary of this month's conversation|Sample feedback for the month|Here is the feedback for the month/,
  },
  {
    id: "example-email",
    label: "an @example.com address (every seeded person has one)",
    pattern: /[A-Za-z0-9._%+-]+@example\.com/,
  },
  {
    id: "supabase-secret-key",
    label: "a Supabase secret key",
    pattern: /sb_secret_[A-Za-z0-9_-]{20,}/,
  },
  {
    id: "supabase-publishable-key",
    label: "a Supabase publishable key (the app has no browser client, so none should be inlined)",
    pattern: /sb_publishable_[A-Za-z0-9_-]{20,}/,
  },
  {
    id: "jwt",
    label: "a JSON Web Token",
    pattern: /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/,
  },
  {
    id: "service-role",
    label: "the name of the service-role key",
    pattern: /service_role/,
  },
  {
    id: "openai-key",
    label: "an OpenAI API key (it lives only in Edge Function secrets)",
    // `\b` so ordinary words ending in "sk" ("task-", "risk-") are not mistaken for a key.
    pattern: /\bsk-(?:(?:proj|svcacct|admin)-[A-Za-z0-9_-]{20,}|[A-Za-z0-9]{32,})/,
  },
  {
    id: "provider-setting",
    label: "the name of an OpenAI setting (OPENAI_* exists only in Edge Function secrets)",
    pattern: /OPENAI_(?:API_KEY|MODEL|BASE_URL)/,
  },
  {
    id: "service-only-function",
    label: "the name of a database function only the Edge Function may call (it holds the service role)",
    pattern: /start_ai_generation|create_ai_insight_draft/,
  },
  {
    id: "hidden-insight-column",
    label: "the name of an insight column nobody may read through the API (who approved it, or its source hash)",
    pattern: /approved_by|source_review_hash/,
  },
  {
    id: "demo-password",
    label: "the local demo password",
    pattern: /crystal-demo-2026/,
  },
];

const MAX_FILE_BYTES = 20 * 1024 * 1024;

function* walk(directory) {
  let entries;
  try {
    entries = fs.readdirSync(directory, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(directory, entry.name);
    // Symbolic links are not followed: they could point outside the build.
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) yield* walk(full);
    else if (entry.isFile()) yield full;
  }
}

/**
 * @returns {{ filesScanned: number, missing: string[], findings: { file: string, ruleId: string, label: string }[] }}
 * `missing` lists scanned directories that do not exist: that must never read as "clean".
 */
export function scanBuildOutput(root, rules = RULES) {
  const findings = [];
  const missing = [];
  let filesScanned = 0;

  for (const relative of SCANNED_DIRECTORIES) {
    const directory = path.join(root, relative);
    if (!fs.existsSync(directory)) {
      missing.push(relative);
      continue;
    }
    for (const file of walk(directory)) {
      if (fs.statSync(file).size > MAX_FILE_BYTES) continue;
      filesScanned += 1;
      const text = fs.readFileSync(file, "utf8");
      for (const rule of rules) {
        if (rule.pattern.test(text)) {
          findings.push({ file: path.relative(root, file), ruleId: rule.id, label: rule.label });
        }
      }
    }
  }
  return { filesScanned, missing, findings };
}
