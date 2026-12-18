import { BotIcon, CheckCircle2Icon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { InsightContentView } from "./insight-content-view";
import type { MyInsightView } from "./my-insight-view";

// The employee's AI Performance Insights panel. Server-rendered, read-only, and
// free of any manager code: it imports no action, no editor, no generate button
// and no query. Everything it shows arrives as props.
//
// It says plainly that the text is AI-assisted and that their manager approved it,
// and it never says who: the approver's identity is the manager's, not shown here.
export const MY_INSIGHT_HEADING_ID = "my-ai-insights-heading";

export function MyInsightPanel({ insight }: { insight: MyInsightView | "none" | "unavailable" }) {
  return (
    <section aria-labelledby={MY_INSIGHT_HEADING_ID}>
      <h2 id={MY_INSIGHT_HEADING_ID} className="mb-3 text-base font-semibold">
        AI performance insights
      </h2>
      <Card className="gap-5 px-4 shadow-card md:px-6">
        {insight === "none" ? (
          <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
            No insight has been shared with you yet.
          </p>
        ) : null}
        {insight === "unavailable" ? (
          <p role="status" className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
            Your insight could not be loaded right now. Reload the page to try again.
          </p>
        ) : null}
        {typeof insight === "object" ? <Shared insight={insight} /> : null}
      </Card>
    </section>
  );
}

function Shared({ insight }: { insight: MyInsightView }) {
  return (
    <div className="flex flex-col gap-5" data-testid="my-insight">
      <p className="flex items-start gap-2 text-sm text-muted-foreground">
        <BotIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span>
          Written with the help of an AI from your saved monthly reviews, then reviewed and approved by your manager. It describes what
          your reviews say and does not give or change a score.
        </span>
      </p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Badge variant="outline" data-testid="my-insight-label">
          AI-assisted · Manager-approved
        </Badge>
        <p className="text-xs text-muted-foreground">
          {insight.approvedOn ? `Approved on ${insight.approvedOn}. ` : ""}
          Based on {insight.reviewCount} saved reviews, {insight.period}.
        </p>
      </div>
      <p className="flex items-start gap-2 rounded-lg bg-success px-3 py-2.5 text-sm text-success-foreground">
        <CheckCircle2Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span>Your manager approved this insight. Open any evidence to read the original review it comes from.</span>
      </p>
      <InsightContentView view={insight} />
    </div>
  );
}

export function MyInsightSkeleton() {
  return (
    <div role="status" aria-live="polite">
      <span className="sr-only">Loading AI insights…</span>
      <div aria-hidden="true" className="h-40 animate-pulse rounded-xl bg-muted" />
    </div>
  );
}
