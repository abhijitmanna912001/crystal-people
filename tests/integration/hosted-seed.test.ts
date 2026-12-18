// Validates supabase/hosted/seed-demo.sql against a SCRATCH database inside the
// LOCAL Supabase Postgres container. Synthetic data only.
//
// Nothing here can reach a hosted project:
//   * every command runs through `docker exec` in the local database container;
//   * the script is run over TCP with `hostaddr=127.0.0.1` (and PGHOSTADDR set),
//     so the host NAME the script checks is only a label, never looked up;
//   * the scratch database is separate from the one the other suites use, so
//     these tests can empty tables freely.
// The scratch database gets the real schema (dumped from the local stack:
// Auth, public, private) and the real migration versions.
import { spawn, spawnSync, execFileSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { PsqlSession } from "../support/psql-session";

const DB_CONTAINER = process.env.SUPABASE_DB_CONTAINER ?? "supabase_db_crystal-people";
const SCRATCH_DB = "hosted_seed_test";
const PROJECT_REF = "mwttntymcrrfbktgjglb";
const POOLER_ROLE = `postgres.${PROJECT_REF}`;
const ROOT = process.cwd();
const SCRIPT = fs.readFileSync(path.join(ROOT, "supabase/hosted/seed-demo.sql"), "utf8");
const EMAILS = ["marcus.hale@example.com", "amara.okafor@example.com", "bastian.lindqvist@example.com"];

const SQL_TIMEOUT_MS = 30_000;
const SCRIPT_TIMEOUT_MS = 120_000;
const BACKEND_WAIT_MS = 15_000;

/**
 * Privileged SQL in the local container. Throws on error.
 * Stopping the `docker exec` client does NOT stop a query already running inside the container,
 * so a timeout against the scratch database also terminates that database's backends.
 */
function sql(database: string, statement: string): string {
  try {
    return execFileSync(
      "docker",
      ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-d", database, "-v", "ON_ERROR_STOP=1", "-Atq"],
      { input: statement, encoding: "utf8", timeout: SQL_TIMEOUT_MS },
    ).trim();
  } catch (error) {
    if (database === SCRATCH_DB && (error as NodeJS.ErrnoException).code === "ETIMEDOUT") {
      try {
        terminateScratchBackends();
      } catch {
        // The timeout below is the error to report.
      }
      throw new Error(
        `SQL on ${SCRATCH_DB} timed out after ${SQL_TIMEOUT_MS} ms (its backends were terminated): ${statement.trim().slice(0, 80)}`,
        { cause: error },
      );
    }
    throw error;
  }
}
const scratch = (statement: string) => sql(SCRATCH_DB, statement);

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Terminates every client backend connected to the SCRATCH database, and only that database, then
 * waits until none remain. It runs from a connection to the `postgres` database, so it never
 * counts or terminates itself (and `pid <> pg_backend_pid()` says so again). Sessions that are
 * running or waiting for a lock go first, idle-in-transaction holders last, so releasing a
 * holder's locks can not let a waiting statement run. Throws, naming the survivors, if any backend
 * is still there after the timeout.
 */
function terminateScratchBackends(timeoutMs = BACKEND_WAIT_MS): void {
  const deadline = Date.now() + timeoutMs;
  const scope = `datname = '${SCRATCH_DB}' and backend_type = 'client backend' and pid <> pg_backend_pid()`;
  for (;;) {
    sql(
      "postgres",
      `select count(pg_terminate_backend(pid)) from
         (select pid from pg_stat_activity where ${scope} order by (state = 'active') desc, pid) as p;`,
    );
    const left = sql(
      "postgres",
      `select coalesce(string_agg(pid || ' ' || coalesce(state, '?') || ': ' || left(regexp_replace(query, '\\s+', ' ', 'g'), 60), E'\\n'), '')
         from pg_stat_activity where ${scope};`,
    );
    if (left === "") return;
    if (Date.now() >= deadline) {
      throw new Error(`Backends still connected to ${SCRATCH_DB} after ${timeoutMs} ms:\n${left}`);
    }
    sleepSync(50);
  }
}

function scratchBackendCount(): number {
  return Number(
    sql(
      "postgres",
      `select count(*) from pg_stat_activity
       where datname = '${SCRATCH_DB}' and backend_type = 'client backend' and pid <> pg_backend_pid();`,
    ),
  );
}

interface RunOptions {
  host?: string;
  user?: string;
  password?: string;
  /** Value for -v expected_project_ref. `null` leaves the variable unset. */
  ref?: string | null;
  /** Server options for the connection (PGOPTIONS), for example a different default isolation level. */
  pgOptions?: string;
}
interface RunResult {
  status: number | null;
  output: string;
}
interface ScriptRun {
  /** Never rejects: a spawn failure resolves with status null and the error in `output`. */
  done: Promise<RunResult>;
  kill: () => void;
}

/** `docker exec ... psql <conninfo> -X`, to the scratch database over loopback only. */
function connectArgs(options: RunOptions): string[] {
  const { host = `db.${PROJECT_REF}.supabase.co`, user = "postgres", password = "postgres", pgOptions } = options;
  // Hard stop: this harness only ever connects to the loopback address, to the scratch database.
  const conninfo = `host=${host} hostaddr=127.0.0.1 port=5432 user=${user} dbname=${SCRATCH_DB}`;
  const args = ["exec", "-i", "-e", `PGPASSWORD=${password}`, "-e", "PGHOSTADDR=127.0.0.1"];
  if (pgOptions) args.push("-e", `PGOPTIONS=${pgOptions}`);
  args.push(DB_CONTAINER, "psql", conninfo, "-X");
  return args;
}

function scriptArgs(options: RunOptions): string[] {
  const { ref = PROJECT_REF } = options;
  const args = connectArgs(options);
  if (ref !== null) args.push("-v", `expected_project_ref=${ref}`);
  args.push("-f", "-");
  return args;
}

/** Runs the real, unmodified script against the scratch database and waits for it. */
function runScript(options: RunOptions = {}): RunResult {
  const result = spawnSync("docker", scriptArgs(options), {
    input: SCRIPT,
    encoding: "utf8",
    timeout: SCRIPT_TIMEOUT_MS,
  });
  if (result.error) {
    // A timeout stops only the docker client; the script's backend could still be running.
    try {
      terminateScratchBackends();
    } catch {
      // Report the original failure below.
    }
    throw new Error(`The seed script run failed (${result.error.message}); scratch backends were terminated.`, {
      cause: result.error,
    });
  }
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

/** Starts the script without waiting (for tests that interleave another connection). */
function startScript(options: RunOptions = {}): ScriptRun {
  const child = spawn("docker", scriptArgs(options), { stdio: ["pipe", "pipe", "pipe"] });
  let output = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => (output += chunk));
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => (output += chunk));
  // A child that dies early would otherwise raise EPIPE on stdin as an unhandled 'error' event.
  child.stdin.on("error", () => undefined);
  const done = new Promise<RunResult>((resolve) => {
    child.on("error", (error) => resolve({ status: null, output: `${output}\nspawn error: ${error.message}` }));
    child.on("close", (status) => resolve({ status, output }));
  });
  child.stdin.end(SCRIPT);
  return { done, kill: () => child.kill() };
}

/** Rejects (and clears its timer either way) if `promise` does not settle in time. */
async function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Timed out after ${ms} ms waiting for ${what}`)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Polls a condition (no fixed sleeps in the test logic) and fails clearly if it never becomes true. */
async function waitFor(description: string, condition: () => boolean, timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Timed out waiting for: ${description}`);
}

/** True while some scratch-database backend is blocked on a lock and its statement matches. */
function isBlockedOn(statementPattern: string): boolean {
  return (
    scratch(`select count(*) from pg_stat_activity
             where datname = '${SCRATCH_DB}' and wait_event_type = 'Lock' and query ~* '${statementPattern}';`) !== "0"
  );
}

function counts() {
  const [settings, employees, reviews, insights, generations] = scratch(
    `select (select count(*) from public.review_settings), (select count(*) from public.employees),
            (select count(*) from public.performance_reviews), (select count(*) from public.ai_insights),
            (select count(*) from public.ai_insight_generations);`,
  )
    .split("|")
    .map(Number);
  return { settings, employees, reviews, insights, generations };
}
const EMPTY = { settings: 0, employees: 0, reviews: 0, insights: 0, generations: 0 };

/** Content and row versions: changes if a row is rewritten, even with identical values. */
function snapshot(): string {
  return scratch(`
    select md5(
      coalesce((select string_agg(e::text || e.xmin::text, '|' order by e.id) from public.employees as e), '') ||
      coalesce((select string_agg(r::text || r.xmin::text, '|' order by r.id) from public.performance_reviews as r), '') ||
      coalesce((select string_agg(s::text || s.xmin::text, '|') from public.review_settings as s), ''));`);
}

function addAuthUser(email: string, kind: "confirmed" | "unconfirmed" | "deleted" | "banned" = "confirmed"): string {
  return scratch(`
    insert into auth.users (id, aud, role, email, email_confirmed_at, deleted_at, banned_until)
    values (gen_random_uuid(), 'authenticated', 'authenticated', '${email}',
      ${kind === "unconfirmed" ? "null" : "now()"},
      ${kind === "deleted" ? "now()" : "null"},
      ${kind === "banned" ? "now() + interval '1 day'" : "null"})
    returning id;`).split("\n")[0];
}
function addAllAuthUsers() {
  for (const email of EMAILS) addAuthUser(email);
}

function resetScratch() {
  const versions = fs
    .readdirSync(path.join(ROOT, "supabase/migrations"))
    .filter((f) => f.endsWith(".sql"))
    .map((f) => f.split("_")[0]);
  scratch(`
    set client_min_messages = warning;
    set session_replication_role = replica;
    drop trigger if exists hosted_seed_test_fail on public.performance_reviews;
    drop function if exists public.hosted_seed_test_fail();
    truncate public.ai_insights, public.ai_insight_generations, public.performance_reviews,
             public.employees, public.review_settings;
    delete from auth.users;
    delete from supabase_migrations.schema_migrations;
    insert into supabase_migrations.schema_migrations (version)
      values ${versions.map((v) => `('${v}')`).join(", ")};`);
}

/** Hash of the synthetic dataset (without Auth links and timestamps) in a database. */
function datasetFingerprint(database: string): string {
  return sql(
    database,
    `select md5(
       (select string_agg(concat_ws('|', id, email, name, department, job_title, start_month, role), E'\\n' order by id) from public.employees) ||
       (select string_agg(concat_ws('|', id, employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id), E'\\n' order by id) from public.performance_reviews) ||
       (select string_agg(concat_ws('|', period_start, reference_month), E'\\n') from public.review_settings));`,
  );
}

beforeAll(() => {
  sql("postgres", `drop database if exists ${SCRATCH_DB} with (force); create database ${SCRATCH_DB};`);
  // Real schema from the local stack, in two separate steps (no shell pipeline), so a failure of
  // either pg_dump or the restore throws and fails the setup. The dump creates `public`, which a
  // new database already has, so the scratch copy of it is dropped first (it is empty).
  const schemaDump = execFileSync(
    "docker",
    ["exec", DB_CONTAINER, "pg_dump", "-U", "postgres", "-d", "postgres", "-s", "--no-owner", "--no-privileges",
      "-n", "auth", "-n", "public", "-n", "private", "-n", "extensions", "-n", "supabase_migrations"],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 60_000 },
  );
  expect(schemaDump).toContain("CREATE TABLE public.performance_reviews");
  sql(SCRATCH_DB, "drop schema public;");
  execFileSync(
    "docker",
    ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-d", SCRATCH_DB, "-X", "-q", "-v", "ON_ERROR_STOP=1", "--single-transaction"],
    { input: schemaDump, encoding: "utf8", stdio: ["pipe", "ignore", "pipe"], timeout: 60_000 },
  );
  // A new database's `public` schema is usable by every role; the restored one lost that grant.
  sql(SCRATCH_DB, "grant usage on schema public to public;");
  sql("postgres", `drop role if exists "${POOLER_ROLE}"; create role "${POOLER_ROLE}" login password 'scratch-only';`);
  expect(scratch("select to_regclass('public.performance_reviews') is not null and to_regclass('auth.users') is not null;")).toBe("t");
}, 120_000);

afterAll(() => {
  sql("postgres", `drop database if exists ${SCRATCH_DB} with (force); drop role if exists "${POOLER_ROLE}";`);
});

beforeEach(() => {
  resetScratch();
});

describe("hosted seed: the script file", () => {
  it("never writes to Auth and never updates, deletes, truncates or drops", () => {
    const code = SCRIPT.split("\n").filter((line) => !line.trimStart().startsWith("--")).join("\n");
    // ("on commit drop" on the temporary tables is the only "drop", and it is not a statement.)
    expect(code.replace(/on commit drop/gi, "")).not.toMatch(/\b(update|delete|truncate|drop|alter)\b/i);
    expect(code).not.toMatch(/\b(insert\s+into|update|delete\s+from|truncate|alter|create\s+\w+)\s+(table\s+)?auth\./i);
    expect(code).not.toMatch(/auth\.identities/i);
  });

  it("is one transaction and holds only synthetic example.com addresses", () => {
    // The one top-level BEGIN states its isolation level (see the "fresh snapshot" test below).
    expect(SCRIPT.match(/^begin\b.*;$/gim)).toEqual(["begin isolation level read committed;"]);
    expect(SCRIPT.match(/^commit;$/gm)).toHaveLength(1);
    const addresses = SCRIPT.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]+/g) ?? [];
    expect(addresses.length).toBeGreaterThan(20);
    for (const address of addresses) expect(address).toMatch(/@example\.com$/);
  });
});

describe("hosted seed: first run", () => {
  it("writes exactly the expected settings, employees, reviews and Auth links", () => {
    const ids = EMAILS.map((email) => addAuthUser(email));
    const run = runScript();
    expect(run.output).toContain("inserted 1 review_settings row, 21 employees, 164 reviews, 3 Auth links");
    expect(run.status).toBe(0);

    expect(counts()).toEqual({ settings: 1, employees: 21, reviews: 164, insights: 0, generations: 0 });
    expect(scratch("select id::text, period_start, reference_month from public.review_settings;")).toBe("true|2026-01-01|2026-12-01");
    expect(scratch("select count(*) filter (where role = 'manager'), count(*) filter (where role = 'employee') from public.employees;")).toBe("1|20");
    expect(scratch("select count(distinct employee_id), count(distinct reviewer_id) from public.performance_reviews;")).toBe("18|1"); // two December joiners have no review yet, as in the local baseline
    expect(scratch("select count(*) from public.performance_reviews where reviewer_id = (select id from public.employees where role = 'manager');")).toBe("164");
    expect(scratch("select count(*) from public.performance_reviews where review_month = '2026-12-01';")).toBe("17");

    // Auth link: each of the three is linked to the Auth user with the same email, by looked-up id.
    const links = scratch("select e.email || '=' || e.auth_user_id from public.employees as e where e.auth_user_id is not null order by e.email;");
    expect(links.split("\n")).toEqual(EMAILS.map((email, i) => `${email}=${ids[i]}`).sort());
    expect(scratch("select count(*) from public.employees where auth_user_id is null;")).toBe("18");
    expect(scratch("select role::text from public.employees where email = 'marcus.hale@example.com';")).toBe("manager");
  });

  it("links to whatever ids the Auth users have (no hard-coded UUIDs)", () => {
    // The local seed's ids (f0000000-...) would be wrong here; the ids below are random.
    const ids = EMAILS.map((email) => addAuthUser(email));
    expect(ids.some((id) => id.startsWith("f0000000-"))).toBe(false);
    expect(runScript().status).toBe(0);
    expect(scratch("select count(*) from public.employees e join auth.users u on u.id = e.auth_user_id and u.email = e.email;")).toBe("3");
    expect(SCRIPT).not.toMatch(/f0000000-0000-4000-8000-00000000000[0-9]/);
  });

  it("has the same employees, reviews and settings as the local seed", () => {
    addAllAuthUsers();
    expect(runScript().status).toBe(0);
    // The main local database was seeded from supabase/seed.sql.
    expect(datasetFingerprint(SCRATCH_DB)).toBe(datasetFingerprint("postgres"));
  });

  it("does not touch Auth rows", () => {
    addAllAuthUsers();
    const before = scratch("select md5(string_agg(u::text || u.xmin::text, '|' order by u.email)) from auth.users u;");
    expect(runScript().status).toBe(0);
    expect(scratch("select md5(string_agg(u::text || u.xmin::text, '|' order by u.email)) from auth.users u;")).toBe(before);
    expect(scratch("select count(*) from auth.users;")).toBe("3");
    expect(scratch("select count(*) from auth.identities;")).toBe("0");
  });
});

describe("hosted seed: repeated execution", () => {
  it("changes nothing the second time and says so", () => {
    addAllAuthUsers();
    expect(runScript().status).toBe(0);
    const before = snapshot();
    const again = runScript();
    expect(again.status).toBe(0);
    expect(again.output).toContain("already holds exactly this dataset. Nothing was changed");
    expect(snapshot()).toBe(before);
    expect(counts()).toEqual({ settings: 1, employees: 21, reviews: 164, insights: 0, generations: 0 });
  });
});

describe("hosted seed: project identity", () => {
  beforeEach(() => addAllAuthUsers());

  it("refuses a different project host", () => {
    const run = runScript({ host: "db.aaaaaaaaaaaaaaaaaaaa.supabase.co" });
    expect(run.status).not.toBe(0);
    expect(run.output).toContain("this connection does not name project");
    expect(counts()).toEqual(EMPTY);
  });

  it("refuses a local or plain host name", () => {
    for (const host of ["localhost", "127.0.0.1", "db.supabase.co", `${PROJECT_REF}.supabase.co`]) {
      const run = runScript({ host });
      expect(run.status, host).not.toBe(0);
      expect(run.output, host).toContain("this connection does not name project");
    }
    expect(counts()).toEqual(EMPTY);
  });

  it("refuses when -v expected_project_ref names another project", () => {
    const run = runScript({ ref: "aaaaaaaaaaaaaaaaaaaa" });
    expect(run.status).not.toBe(0);
    expect(run.output).toContain("expected_project_ref does not match");
    expect(counts()).toEqual(EMPTY);
  });

  it("refuses with a non-zero exit status when -v expected_project_ref is missing", () => {
    const run = runScript({ ref: null });
    expect(run.status).not.toBe(0);
    expect(run.output).toContain("pass -v expected_project_ref");
    expect(counts()).toEqual(EMPTY);
  });

  it("accepts the pooler form (user postgres.<ref>) at the identity step", () => {
    // The scratch role is not named postgres, so the NEXT check (session user) is the one that stops it.
    const run = runScript({ host: "localhost", user: POOLER_ROLE, password: "scratch-only" });
    expect(run.status).not.toBe(0);
    expect(run.output).not.toContain("this connection does not name project");
    expect(run.output).toContain("connect as the postgres role");
    expect(counts()).toEqual(EMPTY);
  });

  it("refuses a pooler user for another project", () => {
    const run = runScript({ host: "localhost", user: "postgres.aaaaaaaaaaaaaaaaaaaa" });
    expect(run.status).not.toBe(0);
    expect(counts()).toEqual(EMPTY);
  });
});

describe("hosted seed: Auth users", () => {
  it.each(EMAILS)("refuses when %s is missing", (missing) => {
    for (const email of EMAILS.filter((e) => e !== missing)) addAuthUser(email);
    const run = runScript();
    expect(run.status).not.toBe(0);
    expect(run.output).toContain(`Auth user ${missing} does not exist`);
    expect(counts()).toEqual(EMPTY);
  });

  it.each(EMAILS)("refuses when %s is not email-confirmed", (unconfirmed) => {
    for (const email of EMAILS) addAuthUser(email, email === unconfirmed ? "unconfirmed" : "confirmed");
    const run = runScript();
    expect(run.status).not.toBe(0);
    expect(run.output).toContain(`Auth user ${unconfirmed} is not email-confirmed`);
    expect(counts()).toEqual(EMPTY);
  });

  it("refuses a deleted or banned Auth user", () => {
    addAuthUser(EMAILS[0], "deleted");
    addAuthUser(EMAILS[1]);
    addAuthUser(EMAILS[2], "banned");
    const run = runScript();
    expect(run.status).not.toBe(0);
    expect(run.output).toContain("is deleted");
    scratch("delete from auth.users where email = 'marcus.hale@example.com';");
    addAuthUser(EMAILS[0]);
    const second = runScript();
    expect(second.status).not.toBe(0);
    expect(second.output).toContain("is banned");
    expect(counts()).toEqual(EMPTY);
  });

  it("refuses when no Auth users exist at all", () => {
    const run = runScript();
    expect(run.status).not.toBe(0);
    expect(counts()).toEqual(EMPTY);
  });
});

describe("hosted seed: schema", () => {
  beforeEach(() => addAllAuthUsers());

  it("refuses when a migration is not recorded as applied", () => {
    scratch("delete from supabase_migrations.schema_migrations where version = '20261220090000';");
    const run = runScript();
    expect(run.status).not.toBe(0);
    expect(run.output).toContain("migrations not applied: {20261220090000}");
    expect(counts()).toEqual(EMPTY);
  });
});

describe("hosted seed: unexpected existing data", () => {
  beforeEach(() => addAllAuthUsers());

  const stray: Record<string, string> = {
    "an employee": `insert into public.employees (email, name, department, job_title, start_month)
                    values ('stray.person@example.com', 'Stray Person', 'None', 'None', '2026-01-01');`,
    "a review_settings row": "insert into public.review_settings (period_start, reference_month) values ('2025-01-01', '2025-12-01');",
    "an ai_insight_generations row": `set session_replication_role = replica;
      insert into public.ai_insight_generations (employee_id, requested_by) values (gen_random_uuid(), gen_random_uuid());`,
    "an ai_insights row": `set session_replication_role = replica;
      insert into public.ai_insights (employee_id, generation_id, content, source_review_hash, source_review_count, source_first_month, source_last_month, created_by)
      values (gen_random_uuid(), gen_random_uuid(),
        '{"summary":"s","strengths":[],"improvementAreas":[],"nextMonthGoals":[]}',
        'v1:' || repeat('a', 64), 2, '2026-01-01', '2026-02-01', gen_random_uuid());`,
  };

  it.each(Object.keys(stray))("refuses when the target holds %s, and leaves it alone", (name) => {
    scratch(stray[name]);
    const before = counts();
    const run = runScript();
    expect(run.status).not.toBe(0);
    expect(run.output).toContain("not exactly this dataset");
    expect(counts()).toEqual(before);
  });

  it("refuses a partly seeded database instead of completing it", () => {
    expect(runScript().status).toBe(0);
    scratch("set session_replication_role = replica; delete from public.performance_reviews where id = 'd0000000-0000-4000-8000-000020202612';");
    const before = snapshot();
    const run = runScript();
    expect(run.status).not.toBe(0);
    expect(run.output).toContain("not exactly this dataset");
    expect(scratch("select count(*) from public.performance_reviews;")).toBe("163");
    expect(snapshot()).toBe(before);
  });

  it("refuses a seeded database where one value was edited, and does not overwrite it", () => {
    expect(runScript().status).toBe(0);
    scratch("update public.performance_reviews set teamwork = 1 where id = 'd0000000-0000-4000-8000-000001202601';");
    const before = snapshot();
    const run = runScript();
    expect(run.status).not.toBe(0);
    expect(run.output).toContain("not exactly this dataset");
    expect(scratch("select teamwork from public.performance_reviews where id = 'd0000000-0000-4000-8000-000001202601';")).toBe("1");
    expect(snapshot()).toBe(before);
  });

  it("refuses a seeded database that has gained a review or an insight", () => {
    expect(runScript().status).toBe(0);
    scratch(`set session_replication_role = replica;
      insert into public.ai_insight_generations (employee_id, requested_by) values (gen_random_uuid(), gen_random_uuid());`);
    const run = runScript();
    expect(run.status).not.toBe(0);
    expect(run.output).toContain("not exactly this dataset");
    expect(counts()).toEqual({ settings: 1, employees: 21, reviews: 164, insights: 0, generations: 1 });
  });
});

describe("hosted seed: one transaction", () => {
  it("rolls back every write when a review insert fails part-way", () => {
    addAllAuthUsers();
    scratch(`
      create function public.hosted_seed_test_fail() returns trigger language plpgsql as $$
      begin
        if (select count(*) from public.performance_reviews) >= 100 then
          raise exception 'injected failure after 100 reviews';
        end if;
        return new;
      end $$;
      create trigger hosted_seed_test_fail before insert on public.performance_reviews
        for each row execute function public.hosted_seed_test_fail();`);
    const run = runScript();
    expect(run.status).not.toBe(0);
    expect(run.output).toContain("injected failure after 100 reviews");
    // Settings and employees were written before the failure; none of it may remain.
    expect(counts()).toEqual(EMPTY);
  });

  it("rolls back when the stored data does not match the dataset after the inserts", () => {
    addAllAuthUsers();
    scratch(`
      create function public.hosted_seed_test_fail() returns trigger language plpgsql as $$
      begin
        new.feedback := 'tampered';
        return new;
      end $$;
      create trigger hosted_seed_test_fail before insert on public.performance_reviews
        for each row execute function public.hosted_seed_test_fail();`);
    const run = runScript();
    expect(run.status).not.toBe(0);
    expect(run.output).toContain("stored reviews differ from the dataset");
    expect(counts()).toEqual(EMPTY);
  });

  it("can be run again after a failed attempt", () => {
    addAllAuthUsers();
    scratch("create function public.hosted_seed_test_fail() returns trigger language plpgsql as $$ begin raise exception 'x'; end $$; create trigger hosted_seed_test_fail before insert on public.performance_reviews for each row execute function public.hosted_seed_test_fail();");
    expect(runScript().status).not.toBe(0);
    scratch("drop trigger hosted_seed_test_fail on public.performance_reviews;");
    expect(runScript().status).toBe(0);
    expect(counts()).toEqual({ settings: 1, employees: 21, reviews: 164, insights: 0, generations: 0 });
  });
});

describe("hosted seed: concurrent writes to the AI tables", () => {
  // Both AI tables are read by the state check, so both must be locked before it runs.
  // Foreign keys are not enforced here (replica mode), so these rows need no employee.
  const writes = {
    ai_insight_generations:
      "insert into public.ai_insight_generations (employee_id, requested_by) values (gen_random_uuid(), gen_random_uuid());",
    ai_insights: `insert into public.ai_insights (employee_id, generation_id, content, source_review_hash, source_review_count, source_first_month, source_last_month, created_by)
      values (gen_random_uuid(), gen_random_uuid(),
        '{"summary":"s","strengths":[],"improvementAreas":[],"nextMonthGoals":[]}',
        'v1:' || repeat('a', 64), 2, '2026-01-01', '2026-02-01', gen_random_uuid());`,
  } as const;
  const tables = Object.keys(writes) as Array<keyof typeof writes>;
  const aiCounts = (table: keyof typeof writes) => ({
    insights: table === "ai_insights" ? 1 : 0,
    generations: table === "ai_insight_generations" ? 1 : 0,
  });

  let sessions: PsqlSession[] = [];
  let seeds: ScriptRun[] = [];

  /**
   * A second connection to the scratch database. It is registered BEFORE it is used, so cleanup
   * sees it even if the very first command fails.
   */
  async function openSession(): Promise<PsqlSession> {
    const session = new PsqlSession();
    sessions.push(session);
    // PsqlSession (tests/support) attaches no 'error' listeners. A missing docker binary or a write
    // to an already-dead psql would otherwise be an uncaught exception that takes the run down.
    const child = (session as unknown as { child: ChildProcessWithoutNullStreams }).child;
    child.on("error", () => undefined);
    child.stdin.on("error", () => undefined);
    await session.run(`\\c ${SCRATCH_DB}`);
    await session.run("set session_replication_role = replica;");
    return session;
  }

  /** Starts a statement on a session without waiting, and marks its promise handled so an early exit can not make it an unhandled rejection. */
  function startWrite(session: PsqlSession, statement: string) {
    const write = session.start(statement);
    write.done.catch(() => undefined);
    return write;
  }

  function startSeed(options: RunOptions = {}): ScriptRun {
    const seed = startScript(options);
    seeds.push(seed);
    return seed;
  }

  /**
   * Leaves no backend behind in the scratch database, whatever state the test ended in.
   * Killing a `docker exec` client or sending `\q` does not stop a statement that is already running
   * or waiting on a lock inside the container, so the backends themselves are terminated, and the
   * function waits until they are gone. Every step runs even if an earlier one failed; problems are
   * collected and thrown together at the end.
   */
  async function cleanupConcurrency(): Promise<void> {
    const problems: string[] = [];
    const attempt = async (what: string, step: () => void | Promise<unknown>) => {
      try {
        await step();
      } catch (error) {
        problems.push(`${what}: ${error instanceof Error ? error.message : String(error)}`);
      }
    };
    const startedSeeds = seeds;
    const openSessions = sessions;
    seeds = [];
    sessions = [];

    // 1. Stop the server-side work first: nothing can run, commit or wake up after this returns.
    await attempt("terminate the scratch database's backends", () => terminateScratchBackends());
    // 2. Then the client processes (they exit by themselves once their connection is gone).
    for (const seed of startedSeeds) await attempt("stop a seed client", () => seed.kill());
    for (const session of openSessions) await attempt("close a session", () => session.close());
    for (const seed of startedSeeds) {
      await attempt("wait for a seed client to exit", () => withTimeout(seed.done, 15_000, "a seed client to exit"));
    }
    // 3. Nothing may have reconnected.
    await attempt("confirm no backend remains", () => terminateScratchBackends());
    if (problems.length > 0) throw new Error(`Concurrency test cleanup failed:\n${problems.join("\n")}`);
  }

  beforeEach(() => addAllAuthUsers());
  // Runs after a passing OR failing test, so cleanup never depends on reaching the last assertion.
  afterEach(cleanupConcurrency);

  it.each(tables)(
    "makes the seed wait for an uncommitted write to %s, then sees it and refuses",
    async (table) => {
      const writer = await openSession();
      await writer.run(`begin; ${writes[table]}`); // uncommitted: invisible to the seed's reads

      const seed = startSeed();
      // Deterministic: the seed is stopped at its LOCK TABLE until the writer finishes.
      await waitFor("the seed to be blocked on its LOCK TABLE", () => isBlockedOn("lock table"));
      expect(counts()).toEqual(EMPTY);

      await writer.run("commit;");
      const run = await withTimeout(seed.done, 60_000, "the seed script to finish");
      expect(run.status).not.toBe(0);
      expect(run.output).toContain("not exactly this dataset");
      // Only the concurrent row exists; the seed wrote nothing.
      expect(counts()).toEqual({ ...EMPTY, ...aiCounts(table) });
    },
  );

  it.each(tables)(
    "makes a write to %s wait until the seed has committed",
    async (table) => {
      // Hold the LAST table in the seed's lock order, so the seed stops there after taking the AI locks.
      const holder = await openSession();
      await holder.run("begin; lock table public.employees in exclusive mode;");

      const seed = startSeed();
      await waitFor("the seed to be blocked on its LOCK TABLE", () => isBlockedOn("lock table"));

      const writer = await openSession();
      const write = startWrite(writer, writes[table]);
      await waitFor(`the write to ${table} to be blocked by the seed's lock`, () =>
        isBlockedOn(`insert into public\\.${table}`),
      );
      expect(write.finished()).toBe(false);
      expect(counts()).toEqual(EMPTY);

      await holder.run("commit;"); // the seed can now take its last lock and run to the end
      const run = await withTimeout(seed.done, 60_000, "the seed script to finish");
      expect(run.output).toContain("inserted 1 review_settings row, 21 employees, 164 reviews, 3 Auth links");
      expect(run.status).toBe(0);

      await write.done; // only now does the write go through
      expect(counts()).toEqual({ settings: 1, employees: 21, reviews: 164, ...aiCounts(table) });
    },
  );

  it("classifies with a fresh snapshot even when the session default is REPEATABLE READ", async () => {
    const pgOptions = "-c default_transaction_isolation=repeatable\\ read";
    // The option must really change the default, or this test would prove nothing.
    const shown = spawnSync("docker", [...connectArgs({ pgOptions }), "-Atc", "show default_transaction_isolation"], {
      encoding: "utf8",
      timeout: SQL_TIMEOUT_MS,
    });
    expect(shown.stdout.trim()).toBe("repeatable read");

    const writer = await openSession();
    await writer.run(`begin; ${writes.ai_insight_generations}`);
    const seed = startSeed({ pgOptions });
    await waitFor("the seed to be blocked on its LOCK TABLE", () => isBlockedOn("lock table"));
    await writer.run("commit;");

    // The seed's first query ran BEFORE the writer committed. With a snapshot taken then (what
    // REPEATABLE READ would do) it would classify the AI table as empty and insert the dataset.
    // It must instead see the committed row and refuse.
    const run = await withTimeout(seed.done, 60_000, "the seed script to finish");
    expect(run.status).not.toBe(0);
    expect(run.output).toContain("not exactly this dataset");
    expect(counts()).toEqual({ ...EMPTY, generations: 1 });
  });

  it("cleanup terminates a blocked seed and a blocked writer and nothing mutates afterwards", async () => {
    const holder = await openSession();
    await holder.run("begin; lock table public.employees in exclusive mode;");
    const seed = startSeed();
    await waitFor("the seed to be blocked on its LOCK TABLE", () => isBlockedOn("lock table"));
    const writer = await openSession();
    startWrite(writer, writes.ai_insights);
    await waitFor("the write to be blocked", () => isBlockedOn("insert into public\\.ai_insights"));
    expect(scratchBackendCount()).toBeGreaterThanOrEqual(3); // holder, seed, writer

    // The same function afterEach runs, called here as if the test had just failed.
    await cleanupConcurrency();

    expect(scratchBackendCount()).toBe(0);
    const run = await withTimeout(seed.done, 15_000, "the orphaned seed client to exit");
    expect(run.status).not.toBe(0); // it lost its connection; it did not finish
    expect(scratchBackendCount()).toBe(0);
    expect(counts()).toEqual(EMPTY); // neither the seed's data nor the writer's row was committed
  });
});
