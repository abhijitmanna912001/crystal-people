import assert from "node:assert/strict";
import test from "node:test";

import {
  extractPublicSettings,
  formatEnvLines,
  parseEnvOutput,
} from "./local-supabase.mjs";

const SAMPLE = [
  'API_URL="http://127.0.0.1:54321"',
  'DB_URL="postgresql://postgres:postgres@127.0.0.1:54322/postgres"',
  'PUBLISHABLE_KEY="sb_publishable_example"',
  'SECRET_KEY="sb_secret_MUST_NOT_LEAK"',
  'JWT_SECRET="super-secret-jwt-token-MUST_NOT_LEAK"',
  'SERVICE_ROLE_KEY="service-MUST_NOT_LEAK"',
  "Stopped services: [x]",
].join("\n");

test("parseEnvOutput strips quotes and ignores non KEY=value lines", () => {
  const map = parseEnvOutput(SAMPLE);
  assert.equal(map.get("API_URL"), "http://127.0.0.1:54321");
  assert.equal(map.has("Stopped services: [x]"), false);
});

test("extractPublicSettings returns only url and publishable key", () => {
  const settings = extractPublicSettings(SAMPLE);
  assert.deepEqual(Object.keys(settings).sort(), ["publishableKey", "url"]);
  assert.equal(settings.publishableKey, "sb_publishable_example");
});

test("formatted output never contains secret values", () => {
  const out = formatEnvLines(extractPublicSettings(SAMPLE));
  assert.doesNotMatch(out, /MUST_NOT_LEAK/);
  assert.match(out, /^NEXT_PUBLIC_SUPABASE_URL=http:\/\/127\.0\.0\.1:54321$/m);
});

test("falls back to ANON_KEY", () => {
  const s = extractPublicSettings('API_URL="http://localhost:54321"\nANON_KEY="anon"');
  assert.equal(s.publishableKey, "anon");
});

test("rejects non-loopback hosts", () => {
  assert.throws(
    () => extractPublicSettings('API_URL="https://abc.supabase.co"\nPUBLISHABLE_KEY="k"'),
    /non-loopback/,
  );
});

test("rejects missing values", () => {
  assert.throws(() => extractPublicSettings('PUBLISHABLE_KEY="k"'), /API_URL/);
  assert.throws(() => extractPublicSettings('API_URL="http://127.0.0.1:1"'), /KEY/);
});
