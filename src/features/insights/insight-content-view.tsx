import { ChevronRightIcon, FileTextIcon, TriangleAlertIcon } from "lucide-react";
import Link from "next/link";

import { cn } from "@/lib/utils";

import type { EvidenceView, InsightGoalView, InsightItemView, InsightView } from "./insight-view";

// The body of an insight: summary, strengths, improvement areas and goals, each
// claim with the evidence behind it.
//
// A plain component with no client state (no "use client"), so it renders on the
// server and ships no JavaScript of its own. Each piece of evidence is a native
// <details> element: the manager opens it to read the original review text or
// score next to the claim. Every string here came out of the model, so it is
// only ever rendered as text by React (escaped). Nothing uses
// dangerouslySetInnerHTML, and a quote is highlighted by splitting the original
// text around it, never by building markup from it.

export function InsightContentView({ view }: { view: InsightView }) {
  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby={`${view.id}-summary`}>
        <h3 id={`${view.id}-summary`} className="mb-1.5 text-sm font-semibold">
          Summary
        </h3>
        <p className="text-sm leading-relaxed">{view.summary}</p>
      </section>

      <ItemSection id={`${view.id}-strengths`} title="Strengths" items={view.strengths} />
      <ItemSection id={`${view.id}-areas`} title="Improvement areas" items={view.improvementAreas} />

      <section aria-labelledby={`${view.id}-goals`}>
        <h3 id={`${view.id}-goals`} className="mb-2 text-sm font-semibold">
          Goals for next month
        </h3>
        <ul className="flex flex-col gap-4">
          {view.nextMonthGoals.map((goal, index) => (
            <GoalCard key={index} goal={goal} />
          ))}
        </ul>
      </section>
    </div>
  );
}

function ItemSection({ id, title, items }: { id: string; title: string; items: InsightItemView[] }) {
  return (
    <section aria-labelledby={id}>
      <h3 id={id} className="mb-2 text-sm font-semibold">
        {title}
      </h3>
      <ul className="flex flex-col gap-4">
        {items.map((item, index) => (
          <li key={index} className="rounded-lg border border-border bg-background/60 p-3">
            <p className="text-sm font-medium">{item.title}</p>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{item.detail}</p>
            <EvidenceList evidence={item.evidence} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function GoalCard({ goal }: { goal: InsightGoalView }) {
  return (
    <li className="rounded-lg border border-border bg-background/60 p-3">
      <p className="text-sm font-medium">{goal.goal}</p>
      <dl className="mt-1 grid gap-1 text-sm leading-relaxed text-muted-foreground">
        <div>
          <dt className="inline font-medium text-foreground">Why: </dt>
          <dd className="inline">{goal.rationale}</dd>
        </div>
        <div>
          <dt className="inline font-medium text-foreground">How to tell it was met: </dt>
          <dd className="inline">{goal.successMeasure}</dd>
        </div>
      </dl>
      <EvidenceList evidence={goal.evidence} />
    </li>
  );
}

export function EvidenceList({ evidence }: { evidence: EvidenceView[] }) {
  if (evidence.length === 0) return null;
  return (
    <div className="mt-3">
      <p className="mb-1.5 text-xs font-medium text-muted-foreground">
        Evidence from the reviews. Open one to read the original.
      </p>
      <ul className="flex flex-col gap-1.5">
        {evidence.map((item) => (
          <li key={item.key}>
            <EvidenceDetails item={item} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function EvidenceDetails({ item }: { item: EvidenceView }) {
  return (
    <details className="group rounded-md border border-border bg-card text-sm" data-testid="evidence">
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-md px-2.5 py-1.5 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
        <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0 transition-transform group-open:rotate-90" />
        <span className="font-medium">{item.monthLabel}</span>
        <span aria-hidden="true" className="text-muted-foreground">
          ·
        </span>
        <span>{item.fieldLabel}</span>
        {item.changed ? (
          <span className="ml-auto flex items-center gap-1 text-xs text-destructive">
            <TriangleAlertIcon aria-hidden="true" className="size-3.5" />
            Review changed
          </span>
        ) : null}
      </summary>
      <div className="flex flex-col gap-2 border-t border-border px-3 py-2.5">
        <EvidenceBody item={item} />
        {item.href ? (
          <Link
            href={item.href}
            prefetch={false}
            className={cn("inline-flex w-fit items-center gap-1.5 text-xs font-medium underline underline-offset-2")}
          >
            <FileTextIcon aria-hidden="true" className="size-3.5" />
            Open the {item.monthLabel} review
          </Link>
        ) : null}
      </div>
    </details>
  );
}

function EvidenceBody({ item }: { item: EvidenceView }) {
  const { source } = item;

  if (source.kind === "missing") {
    return (
      <p className="text-sm text-muted-foreground">
        There is no saved review for {item.monthLabel} any more, so this evidence can not be checked.
      </p>
    );
  }

  if (source.kind === "score") {
    return (
      <p className="text-sm">
        <span className="text-muted-foreground">Original score, {item.monthLabel}: </span>
        <span className="font-medium">
          {source.label} {source.value} of 5
        </span>
      </p>
    );
  }

  return (
    <>
      <p className="text-xs text-muted-foreground">
        {source.found
          ? `The original ${item.monthLabel} feedback. The words the insight relied on are marked.`
          : `The original ${item.monthLabel} feedback, as it stands now.`}
      </p>
      <blockquote className="border-l-2 border-border pl-3 text-sm leading-relaxed">
        {source.found ? (
          <>
            {source.before}
            <mark className="rounded-sm bg-accent px-0.5 font-semibold text-accent-foreground underline decoration-dotted underline-offset-2">
              {source.quote}
            </mark>
            {source.after}
          </>
        ) : (
          source.before
        )}
      </blockquote>
      {item.changed ? (
        <p role="note" className="flex items-start gap-1.5 text-xs text-destructive">
          <TriangleAlertIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
          This review has changed since the insight was generated. The quoted words are no longer in it.
        </p>
      ) : null}
    </>
  );
}
