import { BotIcon, CheckCircle2Icon, EyeOffIcon, TriangleAlertIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";

import type { InsightContent } from "@insight-shared/insight-schema.ts";

import { GenerateInsightButton, type GenerationUi } from "./generate-insight-button";
import { GenerationNotice } from "./generation-notice";
import type { GenerationState } from "./generation-status";
import { InsightContentView } from "./insight-content-view";
import { InsightEditor } from "./insight-editor";
import type { InsightView } from "./insight-view";
import { InsightWorkspace } from "./insight-workspace";

// The AI Performance Insights panel on the manager's employee page. Renders on
// the server; the only client code is the generate button.
//
// What it must always make clear:
//   * the text was written by an AI, from the saved reviews;
//   * in this task it is a DRAFT: not approved, and the employee can not see it;
//   * every claim has evidence the manager can open and check.

type InsightPanelProps = {
  employeeId: string;
  /** Saved reviews this employee has (all of them, any month). */
  reviewCount: number;
  /** What the database says about generation (running, last failure, cooldown, usage). */
  generation: GenerationState;
  /** The insight to show, `null` when there is none, or a reason it can not be shown. */
  insight:
    | { state: "none" }
    | { state: "unreadable" }
    | { state: "unavailable" }
    | {
        state: "shown";
        view: InsightView;
        /** The validated content the view was built from. The editor starts from it. */
        content: InsightContent;
        /** Who asked for it and who approved it, as names. `null` when not known. */
        provenance: { createdByName: string; approvedByName: string | null } | null;
        /** An insight is approved right now (visible to the employee) and approving this draft would replace it. */
        replaces: { approvedOn: string | null } | null;
        /** The approved insight on record, if any, and whether it is out of date (and so hidden from the employee). */
        approved: { approvedOn: string | null; stale: boolean } | null;
      };
};

const STATUS_LABEL: Record<InsightView["status"], string> = {
  draft: "AI draft · not approved",
  approved: "Approved",
  rejected: "Rejected draft",
  superseded: "Replaced",
};

function toUi(generation: GenerationState): GenerationUi {
  return {
    asOf: generation.asOf,
    phase: generation.phase,
    expiresInSeconds: generation.expiresInSeconds,
    cooldownSeconds: generation.cooldownSeconds,
    remainingToday: generation.remainingToday,
    dailyCap: generation.dailyCap,
    capReached: generation.capReached,
  };
}
export function InsightPanel({ employeeId, reviewCount, insight, generation }: InsightPanelProps) {
  const view = insight.state === "shown" ? insight.view : null;
  // A draft or an approved insight that matches the current reviews: a new one would be identical.
  const upToDate = view !== null && !view.stale && (view.status === "draft" || view.status === "approved");
  const replacesDraft = view !== null && view.status === "draft" && view.stale;
  const headingId = "ai-insights-heading";

  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} className="mb-3 text-base font-semibold">
        AI performance insights
      </h2>
      <Card className="gap-5 px-4 shadow-card md:px-6">
        <p className="flex items-start gap-2 text-sm text-muted-foreground">
          <BotIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>
            Written by an AI from this employee&apos;s saved monthly reviews. It describes what the reviews say and never gives or
            changes a score. Check it against the evidence before relying on it.
          </span>
        </p>

        <InsightWorkspace>
        <GenerateInsightButton
          employeeId={employeeId}
          reviewCount={reviewCount}
          hasInsight={view !== null}
          upToDate={upToDate}
          replacesDraft={replacesDraft}
          approved={insight.state === "shown" ? insight.approved : null}
          generation={toUi(generation)}
        />
        <GenerationNotice generation={generation} />

        {insight.state === "none" ? (
          <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
            No insight has been generated for this employee yet.
          </p>
        ) : null}

        {insight.state === "unavailable" ? (
          <p role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2.5 text-sm">
            <TriangleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
            <span>The saved insight could not be loaded right now. Reload the page to try again.</span>
          </p>
        ) : null}

        {insight.state === "unreadable" ? (
          <p role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2.5 text-sm">
            <TriangleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
            <span>A saved insight exists but can not be shown because it does not pass the content checks. It has not been changed.</span>
          </p>
        ) : null}

        {view ? (
          <div className="flex flex-col gap-5 border-t border-border pt-5" data-testid="insight">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <Badge variant={view.stale ? "destructive" : view.status === "draft" ? "secondary" : "outline"} data-testid="insight-status">
                {STATUS_LABEL[view.status]}
                {view.stale && (view.status === "draft" || view.status === "approved") ? " · out of date" : ""}
              </Badge>
              <p className="text-xs text-muted-foreground">
                Based on {view.reviewCount} saved reviews, {view.period}.
              </p>
            </div>

            {view.status === "draft" ? (
              <p className="flex items-start gap-2 rounded-lg bg-accent px-3 py-2.5 text-sm text-accent-foreground">
                <EyeOffIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                <span>This is an AI-generated draft and has not been approved. The employee can not see it.</span>
              </p>
            ) : null}

            {view.status === "approved" ? (
              <p className="flex items-start gap-2 rounded-lg bg-success px-3 py-2.5 text-sm text-success-foreground" data-testid="approval-note">
                <CheckCircle2Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                <span>
                  Approved
                  {view.approvedOn ? ` on ${view.approvedOn}` : ""}
                  {insight.state === "shown" && insight.provenance?.approvedByName ? ` by ${insight.provenance.approvedByName}` : ""}.{" "}
                  {view.stale
                    ? "A review has changed since, so this insight is out of date and is no longer shown to the employee. They see nothing until you generate a new insight and approve it."
                    : "The employee can see this insight. It can not be edited."}
                </span>
              </p>
            ) : null}

            {view.status === "rejected" ? (
              <p className="flex items-start gap-2 rounded-lg bg-accent px-3 py-2.5 text-sm text-accent-foreground">
                <EyeOffIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                <span>This draft was rejected. The employee never saw it, and it can not be edited. Generate a new insight if you want one.</span>
              </p>
            ) : null}

            {view.stale && view.status !== "draft" && view.status !== "approved" ? (
              <p role="note" className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2.5 text-sm">
                <TriangleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
                <span>A review changed after this insight was generated, so it may no longer match the reviews.</span>
              </p>
            ) : null}

            {view.status === "draft" && insight.state === "shown" ? (
              <InsightEditor
                insightId={view.id}
                content={insight.content}
                view={view}
                stale={view.stale}
                replaces={insight.replaces}
              />
            ) : (
              <InsightContentView view={view} />
            )}
          </div>
        ) : null}
        </InsightWorkspace>
      </Card>
    </section>
  );
}

/** Shown while the insight loads, so the rest of the page is not held up. */
export function InsightPanelSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-live="polite" className="flex flex-col gap-3">
      <span className="sr-only">Loading AI insights…</span>
      <div aria-hidden="true" className="h-5 w-48 animate-pulse rounded-lg bg-muted" />
      <div aria-hidden="true" className="h-40 animate-pulse rounded-xl bg-muted" />
    </div>
  );
}
