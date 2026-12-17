#!/usr/bin/env node
/**
 * Resolves the PUBLIC connection settings of the local Supabase stack.
 *
 * Only the API URL and the publishable (anon) key are ever read out of
 * `supabase status -o env`. Secret / service-role / JWT-secret values are
 * discarded and never printed, so the output is safe for CI logs and
 * `$GITHUB_ENV`. The URL must be a loopback address.
 *
 * Usage:
 *   node scripts/local-supabase.mjs            # prints KEY=value lines
 *   node scripts/local-supabase.mjs >> "$GITHUB_ENV"
 */
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** Parses `KEY="value"` / `KEY=value` lines into a map. */
export function parseEnvOutput(text) {
  const out = new Map();
  for (const rawLine of String(text).split(/\r?\n/)) {
    const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(rawLine.trim());
    if (!match) continue;
    let value = match[2].trim();
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
      value = value.slice(1, -1);
    }
    out.set(match[1], value);
  }
  return out;
}

/** Returns only the public settings, or throws with a clear reason. */
export function extractPublicSettings(text) {
  const parsed = parseEnvOutput(text);
  const url = parsed.get("API_URL");
  const key = parsed.get("PUBLISHABLE_KEY") || parsed.get("ANON_KEY");
  if (!url) throw new Error("API_URL missing from supabase status output");
  if (!key) {
    throw new Error("PUBLISHABLE_KEY/ANON_KEY missing from supabase status output");
  }
  let host;
  try {
    host = new URL(url).hostname;
  } catch {
    throw new Error("API_URL is not a valid URL");
  }
  if (!LOOPBACK_HOSTS.has(host)) {
    throw new Error(`Refusing non-loopback API host: ${host}`);
  }
  return { url, publishableKey: key };
}

export function formatEnvLines({ url, publishableKey }) {
  return [
    `NEXT_PUBLIC_SUPABASE_URL=${url}`,
    `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=${publishableKey}`,
  ].join("\n");
}

export function readLocalStatus() {
  return execFileSync("npx", ["supabase", "status", "-o", "env"], {
    encoding: "utf8",
    env: {
      ...process.env,
      SUPABASE_NO_UPDATE_NOTIFIER: "1",
      DO_NOT_TRACK: "1",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
}

export function resolveLocalPublicEnv() {
  return extractPublicSettings(readLocalStatus());
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    process.stdout.write(`${formatEnvLines(resolveLocalPublicEnv())}\n`);
  } catch (error) {
    process.stderr.write(
      `local-supabase: ${error instanceof Error ? error.message : "failed"}\n`,
    );
    process.exit(1);
  }
}
