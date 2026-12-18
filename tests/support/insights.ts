/** Test-only helpers for AI insights, against the LOCAL database. */
import { validContent } from "@insight-shared/testing/fixtures.ts";
import { sql } from "./local-db";

export type Content = ReturnType<typeof validContent>;

/** The synthetic content every test starts from (never real data). */
export const baseContent = (): Content => validContent();

/** Removes every insight and run, so a test starts clean. Reviews are restored separately. */
export function clearInsights(): void {
  sql(`delete from public.ai_insights; delete from public.ai_insight_generations;`);
}

/**
 * Creates a draft the way the Edge Function does: a run, then the service-role
 * function, which re-checks the source hash itself. Returns the insight id.
 */
export function seedDraft(employeeId: string, managerId: string, content: Content = baseContent()): string {
  const json = JSON.stringify(content).replaceAll("$json$", "");
  return sql(`
    select private.hash_review_source(private.review_source_canonical('${employeeId}')) as h \\gset
    insert into public.ai_insight_generations (employee_id, requested_by)
      values ('${employeeId}', '${managerId}') returning id as g \\gset
    set role service_role;
    select public.create_ai_insight_draft(:'g'::uuid, $json$${json}$json$::jsonb, :'h', 'test-model', 'p1', 's1', 10, 10, 10);
    reset role;
  `)
    .split("\n")
    .filter((line) => /^[0-9a-f-]{36}$/.test(line))
    .at(-1)!;
}
