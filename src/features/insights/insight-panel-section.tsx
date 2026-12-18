import { unstable_rethrow } from "next/navigation";

import type { Review } from "@/types/performance";

import { buildInsightView } from "./insight-view";
import { InsightPanel } from "./insight-panel";
import { buildGenerationState } from "./generation-status";
import { getApprovedInsightMeta, getGenerationStatus, getInsightCurrency, getInsightProvenance, getLatestInsight } from "./queries";

/**
 * The AI insights panel's data, read for THIS request as the signed-in manager
 * (see ./queries: managers only, RLS underneath). Request-time only: wrap in
 * <Suspense>, so the rest of the employee page is not held up by it.
 *
 * `reviews` are the employee's saved reviews that the page already read. They
 * are used on the server to resolve each evidence reference to the original
 * text or score; only what is displayed reaches the browser.
 *
 * A problem with the insight never takes the whole employee page down: it shows
 * a plain notice in the panel and leaves the review history untouched. Next.js
 * control flow (a redirect to sign-in) still passes through.
 */
export async function ManagerInsightSection({ employeeId, reviews }: { employeeId: string; reviews: readonly Review[] }) {
  // The generation state is read first and never allowed to break the panel: if it
  // can not be read, the panel shows what it has and the Edge Function and the
  // database still enforce every limit.
  let generation = buildGenerationState(null);
  try {
    generation = buildGenerationState(await getGenerationStatus(employeeId));
  } catch (error) {
    unstable_rethrow(error);
  }
  let row: Awaited<ReturnType<typeof getLatestInsight>>;
  try {
    row = await getLatestInsight(employeeId);
  } catch (error) {
    unstable_rethrow(error);
    return <InsightPanel employeeId={employeeId} reviewCount={reviews.length} generation={generation} insight={{ state: "unavailable" }} />;
  }
  if (row === null) {
    return <InsightPanel employeeId={employeeId} reviewCount={reviews.length} generation={generation} insight={{ state: "none" }} />;
  }
  // Is the insight still made from the current reviews? Nothing may have marked it
  // stale yet (a change made behind the application), so the database is asked.
  // Only for a draft or approved insight that is not already marked stale.
  let sourceChanged = false;
  if ((row.status === "draft" || row.status === "approved") && row.staleAt === null) {
    try {
      sourceChanged = (await getInsightCurrency(row.id)) === false;
    } catch (error) {
      unstable_rethrow(error);
    }
  }
  const built = buildInsightView({ ...row, sourceChanged }, employeeId, reviews);
  if (!built.ok) {
    return <InsightPanel employeeId={employeeId} reviewCount={reviews.length} generation={generation} insight={{ state: "unreadable" }} />;
  }
  // Two small extras, neither of which is allowed to break the panel: who approved
  // it (for an approved insight) and what the employee can see now, so a
  // draft's confirmation can say what approving it replaces.
  let provenance: Awaited<ReturnType<typeof getInsightProvenance>> = null;
  let replaces: { approvedOn: string | null } | null = null;
  let approved: { approvedOn: string | null; stale: boolean } | null = null;
  try {
    if (row.status === "approved") provenance = await getInsightProvenance(row.id);
    if (row.status === "approved") {
      approved = { approvedOn: built.view.approvedOn, stale: built.view.stale };
    }
    if (row.status === "draft") {
      const meta = await getApprovedInsightMeta(employeeId);
      if (meta && meta.id !== row.id) {
        const approvedOn = meta.approvedAt ? formatDate(meta.approvedAt) : null;
        approved = { approvedOn, stale: meta.stale };
        if (!meta.stale) replaces = { approvedOn };
      }
    }
  } catch (error) {
    unstable_rethrow(error);
  }
  return (
    <InsightPanel
      employeeId={employeeId}
      reviewCount={reviews.length}
      generation={generation}
      insight={{ state: "shown", view: built.view, content: built.content, provenance, replaces, approved }}
    />
  );
}
/** "December 18, 2026", in UTC so it reads the same on the server and for every viewer. */
function formatDate(timestamp: string): string | null {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? null : new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" }).format(date);
}
