// Direct access to the LOCAL database for arranging and checking state. Every
// call goes through `docker exec ... psql` in the local container as the local
// superuser, and refuses anything but a loopback Supabase URL. Test setup only.
import { execFileSync } from "node:child_process";

const CONTAINER = process.env.SUPABASE_DB_CONTAINER ?? "supabase_db_crystal-people";
export const MANAGER_ID = "a0000000-0000-4000-8000-000000000001";
export const MANAGER_AUTH_ID = "f0000000-0000-4000-8000-000000000001";

export function sql(statement: string): string {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const host = url ? new URL(url).hostname : "127.0.0.1";
  if (!["127.0.0.1", "localhost", "[::1]"].includes(host)) throw new Error(`Refusing to run test SQL against non-local host ${host}`);
  return execFileSync("docker", ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-Atq"], {
    input: statement,
    encoding: "utf8",
  }).trim();
}
export const count = (table: string, where = "true") => Number(sql(`select count(*) from public.${table} where ${where};`));
export const employeeUuid = (n: number) => `e0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** No insights and no runs. */
export function clearInsights(): void {
  sql("delete from public.ai_insights; delete from public.ai_insight_generations;");
}
/** Every review that is not part of the seed is removed. */
export function removeAddedReviews(): void {
  sql("delete from public.performance_reviews where id::text not like 'd0000000-0000-4000-8000-%';");
}
/**
 * Makes every run look `seconds` older than it is, so a cooldown or a stale-run
 * limit has passed WITHOUT waiting. `created_at` is frozen by a guard trigger
 * (correctly), so the test turns the triggers off for this one statement.
 */
export function ageRuns(seconds: number): void {
  sql(`
    set session_replication_role = replica;
    update public.ai_insight_generations set created_at = created_at - interval '${Math.round(seconds)} seconds';
    set session_replication_role = origin;
  `);
}
/** Seeded reviews must come out exactly as they went in: none edited, none added, three logins. */
export function assertBaseline(where: string): void {
  const reviews = count("performance_reviews");
  const edited = count("performance_reviews", "updated_at <> created_at");
  const logins = Number(sql("select count(*) from auth.users;"));
  const leftovers = count("ai_insights") + count("ai_insight_generations");
  if (reviews !== 164 || edited !== 0 || logins !== 3 || leftovers !== 0) {
    throw new Error(`${where}: baseline is not intact (reviews ${reviews}, edited ${edited}, logins ${logins}, insight rows ${leftovers}). Run \`npm run db:reset\`.`);
  }
}

export type ReviewSnapshot = { id: string; month: string; quality: number; attendance: number; teamwork: number; feedback: string; updatedAt: string };
export function reviewOf(employee: string, month: string): ReviewSnapshot {
  const json = sql(`select json_build_object('id', id, 'month', to_char(review_month, 'YYYY-MM'), 'quality', output_quality, 'attendance', attendance,
    'teamwork', teamwork, 'feedback', feedback, 'updatedAt', updated_at) from public.performance_reviews where employee_id = '${employee}' and review_month = '${month}-01';`);
  return JSON.parse(json) as ReviewSnapshot;
}
/** Puts a review back exactly as it was, including its timestamp, which an ordinary edit moves. */
export function restoreReview(before: ReviewSnapshot): void {
  sql(`
    set session_replication_role = replica;
    update public.performance_reviews set output_quality = ${before.quality}, attendance = ${before.attendance}, teamwork = ${before.teamwork},
      feedback = $r$${before.feedback}$r$, updated_at = '${before.updatedAt}' where id = '${before.id}';
    set session_replication_role = origin;
  `);
}
/** An edit made the way the application makes it (triggers on), so the staleness trigger runs. */
export function editReviewQuietly(id: string, suffix = " Edited later."): void {
  sql(`update public.performance_reviews set feedback = feedback || $s$${suffix}$s$ where id = '${id}';`);
}
export type InsightRow = { id: string; status: string; approvedBy: string | null; approvedAt: string | null; stale: boolean; content: Record<string, unknown> };
export function insights(employee: string): InsightRow[] {
  const json = sql(`select coalesce(json_agg(json_build_object('id', id, 'status', status, 'approvedBy', approved_by, 'approvedAt', approved_at,
    'stale', stale_at is not null, 'content', content) order by created_at), '[]'::json) from public.ai_insights where employee_id = '${employee}';`);
  return JSON.parse(json) as InsightRow[];
}
export const insightStatus = (id: string) => sql(`select status from public.ai_insights where id = '${id}';`);
/** The model's output exactly as returned, for the insight's own run. */
export const generatedContent = (insightId: string) =>
  JSON.parse(sql(`select generated_content from public.ai_insight_generations where id = (select generation_id from public.ai_insights where id = '${insightId}');`)) as Record<string, unknown>;
/** Who approved an insight and when, as the database stored it (the time as an ISO string). */
export function approvalOf(id: string): { by: string | null; atIso: string | null } {
  const [by, epoch] = sql(`select coalesce(approved_by::text, ''), coalesce(extract(epoch from approved_at)::text, '') from public.ai_insights where id = '${id}';`).split("|");
  return { by: by || null, atIso: epoch ? new Date(Number(epoch) * 1000).toISOString() : null };
}
/**
 * A draft created the way the Edge Function creates one (a run, then the service-role
 * SQL function, which re-checks the reviews' hash), but with content the test chooses.
 * Used where the mocked model can not produce what is needed (a score as evidence).
 */
export function seedDraft(employee: string, content: Record<string, unknown>): string {
  const json = JSON.stringify(content).replaceAll("$json$", "");
  const out = sql(`
    select private.hash_review_source(private.review_source_canonical('${employee}')) as h \\gset
    insert into public.ai_insight_generations (employee_id, requested_by, created_at) values ('${employee}', '${MANAGER_ID}', now() - interval '10 minutes') returning id as g \\gset
    set role service_role;
    select public.create_ai_insight_draft(:'g'::uuid, $json$${json}$json$::jsonb, :'h', 'test-model', 'p1', 's1', 10, 10, 10);
    reset role;
  `);
  return out.split("\n").filter((line) => /^[0-9a-f-]{36}$/.test(line)).at(-1)!;
}
