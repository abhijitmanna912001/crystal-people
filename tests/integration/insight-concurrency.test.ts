// Approval against a concurrent review edit, on two REAL database connections.
// A single pgTAP session can not interleave two writers, so these tests hold one
// transaction open while another acts, and check that the database serialises
// them: an insight is never approved over reviews it was not made from.
//
// Both sessions act as the signed-in manager (the same role and claims the API
// gives a request). Sven (emp-019) has no review for 2026-12, so a review for
// that month is a new, non-seed row that the baseline restore removes.
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { MANAGER_ID, employeeUuid, restoreReviewBaseline, sql } from "../support/local-db";
import { clearInsights, seedDraft } from "../support/insights";
import { PsqlSession } from "../support/psql-session";

const SVEN = employeeUuid(19);
const MANAGER_AUTH = sql(`select auth_user_id from public.employees where id = '${MANAGER_ID}';`);
const AS_MANAGER = `
  set role authenticated;
  select set_config('request.jwt.claims', '{"sub":"${MANAGER_AUTH}","role":"authenticated"}', false);
`;
const INSERT_REVIEW = `
  insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback)
  values ('${SVEN}', '2026-12-01', 3, 3, 3, 'Concurrency test review.');
`;

let a: PsqlSession;
let b: PsqlSession;

beforeEach(async () => {
  restoreReviewBaseline();
  clearInsights();
  a = new PsqlSession();
  b = new PsqlSession();
  await a.run(AS_MANAGER);
  await b.run(AS_MANAGER);
});
afterEach(async () => {
  // Roll back anything still open, so a failed test can not leave a lock behind.
  await a.run("rollback;").catch(() => undefined);
  await b.run("rollback;").catch(() => undefined);
  a.close();
  b.close();
});
afterAll(() => {
  restoreReviewBaseline();
  clearInsights();
});

const pid = async (session: PsqlSession) => Number((await session.run("select pg_backend_pid();")).split("\n").at(-1));
/** Waits until the given backend is blocked on a lock held by another one. */
async function waitUntilBlocked(backend: number) {
  for (let attempt = 0; attempt < 60; attempt++) {
    if (sql(`select count(*) from pg_stat_activity where pid = ${backend} and wait_event_type = 'Lock';`) === "1") return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("The second connection never blocked on the lock.");
}
const row = (id: string) => sql(`select status || '|' || (stale_at is not null) || '|' || coalesce(approved_by::text, '') from public.ai_insights where id = '${id}';`);

describe("two connections: approval and a review change", () => {
  it("a review change in progress makes a concurrent approval wait, then fail as stale (AI006)", async () => {
    const id = seedDraft(SVEN, MANAGER_ID);
    const bPid = await pid(b);
    // A starts to change a review and has not committed. The staleness trigger has marked the insight (and locked its row).
    await a.run(`begin; ${INSERT_REVIEW}`);
    // B tries to approve. It must wait for A, not slip through with the old hash.
    const approving = b.start(`update public.ai_insights set status = 'approved' where id = '${id}' and status = 'draft';`);
    await waitUntilBlocked(bPid);
    expect(approving.finished()).toBe(false);
    // Nothing is approved while A is open.
    expect(row(id)).toBe("draft|false|");
    // A commits: B now sees the stale insight and is refused.
    await a.run("commit;");
    const output = await approving.done;
    expect(output).toContain("AI006");
    expect(row(id)).toBe(`draft|true|`);
  });

  it("an approval in progress makes a concurrent review change wait; the insight ends approved but stale, so it is hidden", async () => {
    const id = seedDraft(SVEN, MANAGER_ID);
    const aPid = await pid(a);
    // B approves and has not committed.
    expect(await b.run(`begin; update public.ai_insights set status = 'approved' where id = '${id}' and status = 'draft';`)).not.toContain("ERROR");
    // A changes a review. The trigger must touch the insight, so it waits for B.
    const changing = a.start(INSERT_REVIEW);
    await waitUntilBlocked(aPid);
    expect(changing.finished()).toBe(false);
    await b.run("commit;");
    const output = await changing.done;
    expect(output).not.toContain("ERROR");
    // The review is saved and the approved insight is now marked stale: the
    // employee policy only shows approved insights that are not stale.
    expect(row(id)).toBe(`approved|true|${MANAGER_ID}`);
    expect(sql(`select count(*) from public.performance_reviews where employee_id = '${SVEN}' and review_month = '2026-12-01';`)).toBe("1");
  });

  it("two simultaneous approvals of the same draft approve it once, and the second changes nothing", async () => {
    const id = seedDraft(SVEN, MANAGER_ID);
    const aPid = await pid(a);
    expect(await b.run(`begin; update public.ai_insights set status = 'approved' where id = '${id}' and status = 'draft';`)).not.toContain("ERROR");
    const stampedAt = () => sql(`select approved_at::text from public.ai_insights where id = '${id}';`);
    const second = a.start(`update public.ai_insights set status = 'approved' where id = '${id}' and status = 'draft';`);
    await waitUntilBlocked(aPid);
    expect(second.finished()).toBe(false);
    await b.run("commit;");
    const firstStamp = stampedAt();
    // The waiting update re-reads the row, finds it is no longer a draft, and matches nothing.
    expect(await second.done).not.toContain("ERROR");
    expect(stampedAt()).toBe(firstStamp);
    expect(row(id)).toBe(`approved|false|${MANAGER_ID}`);
  });
});
