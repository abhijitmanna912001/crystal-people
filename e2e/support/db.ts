import { execFileSync } from "node:child_process";

const CONTAINER = process.env.SUPABASE_DB_CONTAINER ?? "supabase_db_crystal-people";

/** Runs SQL as the LOCAL postgres superuser (test setup only). */
export function sql(statement: string): string {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const host = url ? new URL(url).hostname : "127.0.0.1";
  if (!["127.0.0.1", "localhost", "[::1]"].includes(host)) {
    throw new Error(`Refusing to run test SQL against non-local host ${host}`);
  }
  return execFileSync(
    "docker",
    ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-Atq"],
    { input: statement, encoding: "utf8" },
  ).trim();
}

/** Deletes every review that is not part of the seed. */
export function restoreReviewBaseline(): void {
  sql("delete from public.performance_reviews where id::text not like 'd0000000-0000-4000-8000-%';");
}

export function seededReviewCount(): number {
  return Number(sql("select count(*) from public.performance_reviews where id::text like 'd0000000-0000-4000-8000-%';"));
}

// ---- Temporary test accounts ------------------------------------------------
//
// Some tests need a login the seed does not have: one with no employee record,
// or one that can be pointed at an employee with a gap in their history. They
// are created for the test and removed afterwards. They never touch the seeded
// users, employees or reviews. Ids are fixed so a leftover can always be found
// and removed (see `removeTemporaryAccounts`, run before AND after every suite).

export const DEMO_PASSWORD = "crystal-demo-2026";
/** A login that is linked, one test at a time, to the employee under test. */
export const TEMP_LOGIN = { id: "f0000000-0000-4000-8000-0000000000bb", email: "temp.employee@example.com" } as const;
/** A login with no employee record at all. */
export const NO_RECORD_LOGIN = { id: "f0000000-0000-4000-8000-0000000000aa", email: "no.record@example.com" } as const;

/** The seeded manager's employee id, for inserting a review as the database owner. */
export const MANAGER_ID_FOR_SQL = "a0000000-0000-4000-8000-000000000001";

const SEEDED_EMAILS = ["marcus.hale@example.com", "amara.okafor@example.com", "bastian.lindqvist@example.com"];

/** Creates a confirmed email and password login. Replaces one with the same id. */
export function createLogin({ id, email }: { id: string; email: string }): void {
  if (!email.endsWith("@example.com")) throw new Error("Test logins must use example.com addresses.");
  sql(`
    delete from auth.users where id = '${id}' or email = '${email}';
    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change_token_new, email_change,
      email_change_token_current, reauthentication_token, phone_change, phone_change_token
    ) values (
      '00000000-0000-0000-0000-000000000000', '${id}', 'authenticated', 'authenticated', '${email}',
      extensions.crypt('${DEMO_PASSWORD}', extensions.gen_salt('bf')), now(),
      '{"provider":"email","providers":["email"]}', '{}', now(), now(),
      '', '', '', '', '', '', '', ''
    );
    insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
    values (gen_random_uuid(), '${id}', '${id}', 'email',
      '{"sub":"${id}","email":"${email}","email_verified":true}', now(), now(), now());
  `);
}

/**
 * Makes the temporary login be `employeeId`. One session keeps working across
 * calls: the server resolves the employee from `auth_user_id` on every request,
 * so pointing the same login at another employee changes who it is.
 */
export function linkTempLoginTo(employeeId: string): void {
  sql(`
    update public.employees set auth_user_id = null where auth_user_id = '${TEMP_LOGIN.id}';
    update public.employees set auth_user_id = '${TEMP_LOGIN.id}' where id = '${employeeId}' and auth_user_id is null;
  `);
  const linked = sql(`select count(*) from public.employees where auth_user_id = '${TEMP_LOGIN.id}';`);
  if (linked !== "1") throw new Error(`Could not link the temporary login to ${employeeId} (it already has a login?).`);
}

/**
 * Removes every temporary login and every link to one, and nothing else.
 * Safe to call at any time and any number of times. Deleting the auth user
 * also ends its sessions; employees.auth_user_id is `on delete set null`, and
 * the explicit update makes that independent of the constraint.
 */
export function removeTemporaryAccounts(): void {
  sql(`
    update public.employees set auth_user_id = null
      where auth_user_id in ('${TEMP_LOGIN.id}', '${NO_RECORD_LOGIN.id}');
    delete from auth.users where id in ('${TEMP_LOGIN.id}', '${NO_RECORD_LOGIN.id}')
      or email in ('${TEMP_LOGIN.email}', '${NO_RECORD_LOGIN.email}');
  `);
}

/** Throws unless the logins and their employee links are exactly the seeded three. */
export function assertAccountBaseline(): void {
  const users = sql("select string_agg(email, ',' order by email) from auth.users;");
  const expected = [...SEEDED_EMAILS].sort().join(",");
  if (users !== expected) throw new Error(`Unexpected logins left behind: ${users || "(none)"}. Run \`npm run db:reset\`.`);
  const linked = Number(sql("select count(*) from public.employees where auth_user_id is not null;"));
  if (linked !== SEEDED_EMAILS.length) {
    throw new Error(`Expected ${SEEDED_EMAILS.length} employees with a login, found ${linked}. Run \`npm run db:reset\`.`);
  }
}

export type StoredReview = {
  month: string;
  quality: number;
  attendance: number;
  teamwork: number;
  feedback: string;
};

/** One employee's reviews straight from the database, oldest month first. */
export function reviewsOf(employeeId: string): StoredReview[] {
  const json = sql(`
    select coalesce(json_agg(json_build_object(
      'month', to_char(review_month, 'YYYY-MM'),
      'quality', output_quality, 'attendance', attendance, 'teamwork', teamwork, 'feedback', feedback
    ) order by review_month), '[]'::json)
    from public.performance_reviews where employee_id = '${employeeId}';
  `);
  return JSON.parse(json) as StoredReview[];
}
