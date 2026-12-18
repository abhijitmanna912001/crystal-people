import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { closeSync, mkdirSync, openSync } from "node:fs";
import { createServer, type Server } from "node:http";
import path from "node:path";
import { startMockOpenAi, type MockOpenAi, type Scenario } from "../../tests/support/mock-openai-server";
import { ACCOUNTS, DEMO_PASSWORD } from "./accounts";
import { assertBaseline, clearInsights, removeAddedReviews } from "./db";
import { CONTROL_PORT } from "./mock";

// Starts everything these tests need that Playwright's own `webServer` can not
// give them: the mocked OpenAI (with a control port), the Next.js production
// server with its output in a file, three real sign-ins' worth of API tokens, and
// a database known to be in its seeded state. It refuses to start, with the
// command to run, if the Edge Function or the stack is not up. Everything it
// starts is stopped, and the database checked again, when the run ends.
export const NEXT_LOG = path.join(process.cwd(), "test-results-ai", "next-server.log");

async function until(check: () => Promise<boolean>, what: string, ms = 60_000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check().catch(() => false)) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Timed out waiting for ${what}.`);
}
function controlServer(mock: MockOpenAi): Promise<Server> {
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const body = chunks.length ? (JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>) : {};
      const reply = (status: number, json: unknown) => {
        response.writeHead(status, { "Content-Type": "application/json" });
        response.end(JSON.stringify(json));
      };
      if (request.method === "GET" && request.url === "/requests") return reply(200, mock.requests);
      if (request.method === "POST" && request.url === "/queue") {
        mock.queue(...((body.scenarios as Scenario[]) ?? []));
        return reply(200, {});
      }
      if (request.method === "POST" && request.url === "/slow") {
        mock.setSlowMs(Number(body.ms));
        return reply(200, {});
      }
      if (request.method === "POST" && request.url === "/reset") {
        mock.reset();
        return reply(200, {});
      }
      reply(404, {});
    });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(CONTROL_PORT, "127.0.0.1", () => resolve(server));
  });
}
async function signIn(email: string): Promise<string> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const response = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: DEMO_PASSWORD }),
  });
  const json = (await response.json()) as { access_token?: string };
  if (!response.ok || !json.access_token) throw new Error(`Sign-in failed for ${email} (${response.status}).`);
  return json.access_token;
}

export default async function globalSetup() {
  // 1. The stack and the function, with instructions rather than a confusing error.
  const functionUrl = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/generate-insight`;
  const probe = await fetch(functionUrl, {
    method: "POST",
    headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, "Content-Type": "application/json" },
    body: "{}",
  }).catch(() => null);
  if (!probe || probe.status === 404) {
    throw new Error("The generate-insight function is not being served. In another terminal run: npm run functions:serve");
  }
  assertBaseline("before the run");

  // 2. The mocked OpenAI, and its control port.
  const mock = await startMockOpenAi();
  const control = await controlServer(mock);

  // 3. The production server, logging to a file.
  mkdirSync(path.dirname(NEXT_LOG), { recursive: true });
  const out = openSync(NEXT_LOG, "w");
  const port = process.env.AI_E2E_PORT!;
  const nextBin = path.join(process.cwd(), "node_modules", "next", "dist", "bin", "next");
  const server: ChildProcess = spawn(process.execPath, [nextBin, "start", "--port", port], {
    env: { ...process.env, DEMO_LOGIN_ENABLED: "true", DEMO_PASSWORD },
    stdio: ["ignore", out, out],
  });
  closeSync(out);
  await until(async () => (await fetch(`http://localhost:${port}/login`)).ok, "the Next.js server to start");

  // 4. Tokens for direct API calls, and (local only) the real service keys, so a test can prove they are nowhere in the browser.
  process.env.AI_E2E_TOKENS = JSON.stringify({
    manager: await signIn(ACCOUNTS.manager.email),
    employee: await signIn(ACCOUNTS.employee.email),
    otherEmployee: await signIn(ACCOUNTS.otherEmployee.email),
  });
  const status = execFileSync("npx", ["supabase", "status", "-o", "env"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const secrets: Record<string, string> = {};
  for (const line of status.split("\n")) {
    const match = /^(SERVICE_ROLE_KEY|SECRET_KEY|JWT_SECRET)="?([^"]+)"?$/.exec(line.trim());
    if (match) secrets[match[1]] = match[2];
  }
  process.env.AI_E2E_SECRETS = JSON.stringify(secrets);
  process.env.AI_E2E_STARTED_AT = new Date().toISOString();

  return async () => {
    server.kill("SIGTERM");
    await new Promise<void>((resolve) => control.close(() => resolve()));
    await mock.stop();
    clearInsights();
    removeAddedReviews();
    assertBaseline("after the run");
  };
}
