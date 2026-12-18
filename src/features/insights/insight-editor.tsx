"use client";

import { CheckIcon, CircleAlertIcon, InfoIcon, LoaderCircleIcon, Trash2Icon, XIcon } from "lucide-react";
import { unstable_rethrow } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";

// A type only: erased at build time, so no shared code travels to the browser.
import type { InsightContent } from "@insight-shared/insight-schema.ts";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

import { approveInsight, rejectInsight, saveInsightDraft } from "./actions";
import { EDIT_LIMITS, editFailure, minimumItems, type EditInsightResult, type FieldError } from "./editing";
import { EvidenceList } from "./insight-content-view";
import { useReportUnsavedEdits } from "./insight-workspace";
import type { InsightView } from "./insight-view";

// The editor for a DRAFT insight: the manager rewrites the wording and may remove
// an item, and nothing else.
//
// Evidence can not be changed here, by construction:
//   * an item in the editor carries only its `origin` (its position in the saved
//     draft) and its text; the evidence is never copied into editable state;
//   * the content that is sent is rebuilt by taking every remaining item's
//     evidence from the SAVED draft, by origin;
//   * there is no control to add, reorder or edit evidence;
//   * removing an item removes its evidence with it.
// The Server Actions check all of that again, and so does the database.
//
// This file holds no validator and no schema: it validates nothing itself except
// "not empty". The shared validator runs on the server, where it can be trusted,
// and the browser never receives it.

type Content = InsightContent;

type ItemDraft = { origin: number; title: string; detail: string };
type GoalDraft = { origin: number; goal: string; rationale: string; successMeasure: string };
type Draft = { summary: string; strengths: ItemDraft[]; improvementAreas: ItemDraft[]; nextMonthGoals: GoalDraft[] };

type InsightEditorProps = {
  insightId: string;
  /** The saved draft, validated by the server. The editor's baseline. */
  content: Content;
  /** The same draft, with each claim's evidence resolved against the original reviews. */
  view: InsightView;
  /** A review changed after generation: the draft can be edited or rejected, but not approved. */
  stale: boolean;
  /** An insight is already approved and visible to the employee; approving this one replaces it. */
  replaces: { approvedOn: string | null } | null;
};

const collapse = (text: string) => text.replace(/\s+/g, " ").trim();

function toDraft(content: Content): Draft {
  return {
    summary: content.summary,
    strengths: content.strengths.map((item, origin) => ({ origin, title: item.title, detail: item.detail })),
    improvementAreas: content.improvementAreas.map((item, origin) => ({ origin, title: item.title, detail: item.detail })),
    nextMonthGoals: content.nextMonthGoals.map((item, origin) => ({
      origin,
      goal: item.goal,
      rationale: item.rationale,
      successMeasure: item.successMeasure,
    })),
  };
}

/**
 * The content to send: the manager's wording, with every remaining item's
 * evidence taken from the SAVED draft (by origin). Whitespace is collapsed the
 * same way the server does, so "unsaved changes" means a real change.
 */
function toContent(draft: Draft, saved: Content): Content {
  return {
    summary: collapse(draft.summary),
    strengths: draft.strengths.map((item) => ({
      title: collapse(item.title),
      detail: collapse(item.detail),
      evidence: saved.strengths[item.origin].evidence,
    })),
    improvementAreas: draft.improvementAreas.map((item) => ({
      title: collapse(item.title),
      detail: collapse(item.detail),
      evidence: saved.improvementAreas[item.origin].evidence,
    })),
    nextMonthGoals: draft.nextMonthGoals.map((item) => ({
      goal: collapse(item.goal),
      rationale: collapse(item.rationale),
      successMeasure: collapse(item.successMeasure),
      evidence: saved.nextMonthGoals[item.origin].evidence,
    })),
  };
}

type Notice = { kind: "success" | "error"; message: string };
type Confirming = "approve" | "reject" | null;

/**
 * Next.js keeps a route mounted but hidden after you leave it, with its state, so
 * the body is rebuilt (fresh from the saved draft, no old message) when the route
 * is hidden. It is also rebuilt when a different insight arrives (a new draft
 * replaced this one). It is NOT rebuilt when this draft is saved: the manager's
 * text already is the new baseline, and keeping it keeps their place.
 */
export function InsightEditor(props: InsightEditorProps) {
  const [round, setRound] = useState(0);
  useEffect(() => () => setRound((current) => current + 1), []);
  return <InsightEditorBody key={`${props.insightId}:${round}`} {...props} />;
}

function InsightEditorBody({ insightId, content: saved, view, stale, replaces }: InsightEditorProps) {
  const id = useId();
  const [draft, setDraft] = useState<Draft>(() => toDraft(saved));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<Notice | null>(null);
  const [confirming, setConfirming] = useState<Confirming>(null);
  const [pending, startWorking] = useTransition();
  const inFlight = useRef(false);
  const cancelRef = useRef<HTMLButtonElement>(null);

  const content = toContent(draft, saved);
  const dirty = JSON.stringify(content) !== JSON.stringify(saved);
  // Tell the "Generate again" button, which can not see this state, so it can warn before replacing the draft.
  useReportUnsavedEdits(dirty);

  // Open a confirmation: move focus to the safe choice (Cancel).
  useEffect(() => {
    if (confirming) cancelRef.current?.focus();
  }, [confirming]);

  function update(change: (current: Draft) => Draft) {
    setDraft(change);
    setErrors({});
    setNotice(null);
  }

  function showFailure(result: Extract<EditInsightResult, { ok: false }>) {
    const byPath: Record<string, string> = {};
    for (const { path, message } of result.fieldErrors ?? ([] as FieldError[])) byPath[path] ??= message;
    setErrors(byPath);
    setNotice({ kind: "error", message: result.message });
    setConfirming(null);
  }

  /** Runs one action. At most one at a time; a second click while one runs does nothing. */
  function run(action: () => Promise<EditInsightResult>) {
    if (pending || inFlight.current) return;
    inFlight.current = true;
    setNotice(null);
    setErrors({});
    startWorking(async () => {
      try {
        const result = await action();
        if (result.ok) {
          setConfirming(null);
          setNotice({ kind: "success", message: result.message });
        } else {
          showFailure(result);
        }
      } catch (error) {
        // Let Next.js control flow (a redirect to sign-in) through.
        unstable_rethrow(error);
        showFailure(editFailure("unavailable"));
      } finally {
        inFlight.current = false;
      }
    });
  }

  const hasEmptyText = (() => {
    const texts = [
      draft.summary,
      ...draft.strengths.flatMap((i) => [i.title, i.detail]),
      ...draft.improvementAreas.flatMap((i) => [i.title, i.detail]),
      ...draft.nextMonthGoals.flatMap((g) => [g.goal, g.rationale, g.successMeasure]),
    ];
    return texts.some((text) => collapse(text).length === 0);
  })();

  const save = () => run(() => saveInsightDraft({ insightId, content }));
  const approve = () => run(() => approveInsight({ insightId, ...(dirty ? { content } : {}), confirm: true }));
  const reject = () => run(() => rejectInsight({ insightId, confirm: true }));

  function ask(kind: Exclude<Confirming, null>) {
    if (pending) return;
    if (kind === "approve" && hasEmptyText) {
      setNotice({ kind: "error", message: "Fill in every field before approving. A field can not be empty." });
      return;
    }
    setNotice(null);
    setConfirming(kind);
  }

  const removeItem = (section: "strengths" | "improvementAreas", origin: number) =>
    update((current) => ({ ...current, [section]: current[section].filter((item) => item.origin !== origin) }));
  const removeGoal = (origin: number) =>
    update((current) => ({ ...current, nextMonthGoals: current.nextMonthGoals.filter((item) => item.origin !== origin) }));
  const setItem = (section: "strengths" | "improvementAreas", origin: number, field: "title" | "detail", value: string) =>
    update((current) => ({
      ...current,
      [section]: current[section].map((item) => (item.origin === origin ? { ...item, [field]: value } : item)),
    }));
  const setGoal = (origin: number, field: "goal" | "rationale" | "successMeasure", value: string) =>
    update((current) => ({
      ...current,
      nextMonthGoals: current.nextMonthGoals.map((item) => (item.origin === origin ? { ...item, [field]: value } : item)),
    }));

  return (
    <form
      aria-label="Edit the AI-generated draft"
      aria-busy={pending ? true : undefined}
      noValidate
      onSubmit={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        if (event.key === "Escape" && confirming && !pending) setConfirming(null);
      }}
      className="flex flex-col gap-6"
    >
      <p className="text-sm text-muted-foreground">
        Edit the wording as you like. The evidence behind each claim is fixed: you can remove a claim, but you can not change what it
        points at. Open any evidence to check it against the original review.
      </p>

      <fieldset disabled={pending} className="flex min-w-0 flex-col gap-6 border-0 p-0">
        <legend className="sr-only">Insight text</legend>

        <TextField
          id={`${id}-summary`}
          label="Summary"
          value={draft.summary}
          max={EDIT_LIMITS.summary}
          rows={3}
          error={errors.summary}
          onChange={(value) => update((current) => ({ ...current, summary: value }))}
        />

        <Section title="Strengths" count={draft.strengths.length} min={minimumItems("strengths")} max={EDIT_LIMITS.strengths.maxItems} error={errors.strengths}>
          {draft.strengths.map((item, position) => (
            <ItemEditor
              key={item.origin}
              id={`${id}-strengths-${item.origin}`}
              noun="Strength"
              position={position}
              count={draft.strengths.length}
              min={minimumItems("strengths")}
              evidence={view.strengths[item.origin]?.evidence ?? []}
              errors={errors}
              path={`strengths[${position}]`}
              onRemove={() => removeItem("strengths", item.origin)}
            >
              <TextField id={`${id}-strengths-${item.origin}-title`} label="Title" single value={item.title} max={EDIT_LIMITS.title} error={errors[`strengths[${position}].title`]} onChange={(value) => setItem("strengths", item.origin, "title", value)} />
              <TextField id={`${id}-strengths-${item.origin}-detail`} label="Detail" value={item.detail} max={EDIT_LIMITS.detail} rows={3} error={errors[`strengths[${position}].detail`]} onChange={(value) => setItem("strengths", item.origin, "detail", value)} />
            </ItemEditor>
          ))}
        </Section>

        <Section title="Improvement areas" count={draft.improvementAreas.length} min={minimumItems("improvementAreas")} max={EDIT_LIMITS.improvementAreas.maxItems} error={errors.improvementAreas}>
          {draft.improvementAreas.map((item, position) => (
            <ItemEditor
              key={item.origin}
              id={`${id}-areas-${item.origin}`}
              noun="Improvement area"
              position={position}
              count={draft.improvementAreas.length}
              min={minimumItems("improvementAreas")}
              evidence={view.improvementAreas[item.origin]?.evidence ?? []}
              errors={errors}
              path={`improvementAreas[${position}]`}
              onRemove={() => removeItem("improvementAreas", item.origin)}
            >
              <TextField id={`${id}-areas-${item.origin}-title`} label="Title" single value={item.title} max={EDIT_LIMITS.title} error={errors[`improvementAreas[${position}].title`]} onChange={(value) => setItem("improvementAreas", item.origin, "title", value)} />
              <TextField id={`${id}-areas-${item.origin}-detail`} label="Detail" value={item.detail} max={EDIT_LIMITS.detail} rows={3} error={errors[`improvementAreas[${position}].detail`]} onChange={(value) => setItem("improvementAreas", item.origin, "detail", value)} />
            </ItemEditor>
          ))}
        </Section>

        <Section title="Goals for next month" count={draft.nextMonthGoals.length} min={minimumItems("nextMonthGoals")} max={EDIT_LIMITS.nextMonthGoals.maxItems} error={errors.nextMonthGoals}>
          {draft.nextMonthGoals.map((item, position) => (
            <ItemEditor
              key={item.origin}
              id={`${id}-goals-${item.origin}`}
              noun="Goal"
              position={position}
              count={draft.nextMonthGoals.length}
              min={minimumItems("nextMonthGoals")}
              evidence={view.nextMonthGoals[item.origin]?.evidence ?? []}
              errors={errors}
              path={`nextMonthGoals[${position}]`}
              onRemove={() => removeGoal(item.origin)}
            >
              <TextField id={`${id}-goals-${item.origin}-goal`} label="Goal" value={item.goal} max={EDIT_LIMITS.goal} rows={2} error={errors[`nextMonthGoals[${position}].goal`]} onChange={(value) => setGoal(item.origin, "goal", value)} />
              <TextField id={`${id}-goals-${item.origin}-rationale`} label="Why" value={item.rationale} max={EDIT_LIMITS.rationale} rows={2} error={errors[`nextMonthGoals[${position}].rationale`]} onChange={(value) => setGoal(item.origin, "rationale", value)} />
              <TextField id={`${id}-goals-${item.origin}-measure`} label="How to tell it was met" value={item.successMeasure} max={EDIT_LIMITS.successMeasure} rows={2} error={errors[`nextMonthGoals[${position}].successMeasure`]} onChange={(value) => setGoal(item.origin, "successMeasure", value)} />
            </ItemEditor>
          ))}
        </Section>
      </fieldset>

      {stale ? (
        <p role="note" className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2.5 text-sm">
          <CircleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
          <span>
            A review changed after this draft was generated, so it can not be approved. You can still edit or reject it, or generate a new
            insight from the current reviews.
          </span>
        </p>
      ) : null}

      {notice ? (
        notice.kind === "success" ? (
          <p role="status" className="flex items-start gap-2 rounded-lg bg-success px-3 py-2.5 text-sm text-success-foreground">
            <InfoIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <span>{notice.message}</span>
          </p>
        ) : (
          <div role="alert" className="flex flex-col gap-1.5 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2.5 text-sm">
            <p className="flex items-start gap-2">
              <CircleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
              <span>{notice.message}</span>
            </p>
          </div>
        )
      ) : null}

      <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
        <Button type="button" variant="outline" onClick={save} disabled={pending || !dirty || hasEmptyText} aria-busy={pending ? true : undefined}>
          {pending && confirming === null ? <LoaderCircleIcon aria-hidden="true" data-icon="inline-start" className="animate-spin" /> : null}
          Save draft
        </Button>
        <Button type="button" onClick={() => ask("approve")} disabled={pending || stale} aria-describedby={stale ? `${id}-stale-hint` : undefined}>
          <CheckIcon aria-hidden="true" data-icon="inline-start" />
          Approve
        </Button>
        <Button type="button" variant="destructive" onClick={() => ask("reject")} disabled={pending}>
          <XIcon aria-hidden="true" data-icon="inline-start" />
          Reject
        </Button>
        <p aria-live="polite" className="text-xs text-muted-foreground">
          {dirty ? "You have unsaved changes." : "No unsaved changes."}
        </p>
        {stale ? (
          <p id={`${id}-stale-hint`} className="w-full text-xs text-muted-foreground">
            Approve is unavailable because the reviews changed after this draft was generated.
          </p>
        ) : null}
      </div>

      {confirming ? (
        <div
          role="alertdialog"
          aria-labelledby={`${id}-confirm-title`}
          aria-describedby={`${id}-confirm-body`}
          className="flex flex-col gap-3 rounded-lg border border-border bg-accent px-4 py-3 text-accent-foreground"
        >
          <p id={`${id}-confirm-title`} className="text-sm font-semibold">
            {confirming === "approve" ? "Approve this insight?" : "Reject this draft?"}
          </p>
          <div id={`${id}-confirm-body`} className="flex flex-col gap-1 text-sm">
            {confirming === "approve" ? (
              <>
                <p>The employee will be able to see it, and it will read as your assessment of their reviews. Check it against the evidence first.</p>
                {dirty ? <p>Your unsaved edits are saved as part of approving.</p> : null}
                {replaces ? (
                  <p>
                    This replaces the insight
                    {replaces.approvedOn ? ` approved on ${replaces.approvedOn}` : " that is currently approved"}, which the employee can see now.
                  </p>
                ) : null}
              </>
            ) : (
              <>
                <p>The employee will never see this draft. You can generate a new insight afterwards.</p>
                {dirty ? <p>Your unsaved edits will be discarded.</p> : null}
              </>
            )}
          </div>
          <div className="flex flex-wrap gap-3">
            <Button type="button" variant={confirming === "approve" ? "default" : "destructive"} onClick={confirming === "approve" ? approve : reject} disabled={pending}>
              {pending ? <LoaderCircleIcon aria-hidden="true" data-icon="inline-start" className="animate-spin" /> : null}
              {confirming === "approve" ? "Yes, approve" : "Yes, reject"}
            </Button>
            <Button ref={cancelRef} type="button" variant="outline" onClick={() => setConfirming(null)} disabled={pending}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
    </form>
  );
}

function Section({
  title,
  count,
  min,
  max,
  error,
  children,
}: {
  title: string;
  count: number;
  min: number;
  max: number;
  error: string | undefined;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-sm font-semibold">
        {title} <span className="font-normal text-muted-foreground">({count}; keep {min} to {max})</span>
      </h3>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex flex-col gap-4">{children}</div>
    </section>
  );
}

function ItemEditor({
  id,
  noun,
  position,
  count,
  min,
  evidence,
  errors,
  path,
  onRemove,
  children,
}: {
  id: string;
  noun: string;
  position: number;
  count: number;
  min: number;
  evidence: InsightView["strengths"][number]["evidence"];
  errors: Record<string, string>;
  path: string;
  onRemove: () => void;
  children: React.ReactNode;
}) {
  const atMinimum = count <= min;
  const evidenceError = errors[`${path}.evidence`];
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border bg-background/60 p-3" data-testid="item-editor">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium">
          {noun} {position + 1}
        </p>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onRemove}
          disabled={atMinimum}
          aria-label={`Remove ${noun.toLowerCase()} ${position + 1}`}
          aria-describedby={atMinimum ? `${id}-min` : undefined}
        >
          <Trash2Icon aria-hidden="true" data-icon="inline-start" />
          Remove
        </Button>
      </div>
      {atMinimum ? (
        <p id={`${id}-min`} className="-mt-2 text-xs text-muted-foreground">
          At least {min} must stay.
        </p>
      ) : null}
      {children}
      {evidenceError ? (
        <p role="alert" className="text-sm text-destructive">
          {evidenceError}
        </p>
      ) : null}
      <EvidenceList evidence={evidence} />
    </div>
  );
}

function TextField({
  id,
  label,
  value,
  max,
  rows = 2,
  single = false,
  error,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  max: number;
  rows?: number;
  single?: boolean;
  error: string | undefined;
  onChange: (value: string) => void;
}) {
  const errorId = `${id}-error`;
  const countId = `${id}-count`;
  const shared = {
    id,
    value,
    maxLength: max,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": error ? `${countId} ${errorId}` : countId,
  } as const;
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {single ? (
        <Input {...shared} onChange={(event) => onChange(event.target.value)} />
      ) : (
        <Textarea {...shared} rows={rows} className="min-h-0" onChange={(event) => onChange(event.target.value)} />
      )}
      <p id={countId} className="text-xs text-muted-foreground">
        {value.length} of {max} characters
      </p>
      {error ? (
        <p id={errorId} role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
