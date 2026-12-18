"use client";
import { CircleAlertIcon, InfoIcon, LoaderCircleIcon, SparklesIcon } from "lucide-react";
import { unstable_rethrow, useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { generateInsight } from "./actions";
import { generateFailure, MIN_REVIEWS_FOR_INSIGHT, type GenerateInsightResult } from "./generation";
import { useUnsavedEdits } from "./insight-workspace";

/** What the page knows about generation right now. All of it came from the database, with its clock. */
export type GenerationUi = {
  /** Changes with every render of the page, so a fresh value restarts the countdown. */
  asOf: string;
  /** A run is going (`running`), is stuck past the limit (`expired`), or nothing is going. */
  phase: "idle" | "running" | "expired";
  /** While running: seconds until it is presumed dead and the page should look again. */
  expiresInSeconds: number;
  /** Seconds until the cooldown for this employee ends. 0 when none. */
  cooldownSeconds: number;
  /** Generations the manager has left today, and the daily total. */
  remainingToday: number;
  dailyCap: number;
  capReached: boolean;
};
export const IDLE_GENERATION: GenerationUi = {
  asOf: "",
  phase: "idle",
  expiresInSeconds: 0,
  cooldownSeconds: 0,
  remainingToday: 0,
  dailyCap: 0,
  capReached: false,
};

type GenerateInsightButtonProps = {
  employeeId: string;
  /** How many saved reviews this employee has. The server counted them. */
  reviewCount: number;
  /** An insight already exists on this page (of any status). Only changes the label. */
  hasInsight: boolean;
  /** A draft or approved insight that matches the current reviews exists: a new one would be identical, so none is made. */
  upToDate?: boolean;
  /** A draft exists that a new insight would replace (it is out of date). Replacing it asks first. */
  replacesDraft?: boolean;
  /** The approved insight, if any, and whether it is out of date (and so already hidden from the employee). */
  approved?: { approvedOn: string | null; stale: boolean } | null;
  generation?: GenerationUi;
};

/**
 * "Generate insights" / "Generate again": the minimum-review rule, the cooldown
 * with a live countdown, the daily allowance, a run already in progress, and a
 * confirmation before an out-of-date draft is replaced.
 *
 * It calls the `generateInsight` Server Action, which checks who is asking,
 * validates the id and talks to the Edge Function; this component holds no token,
 * role or key and sends only the employee id. EVERY rule shown here (cooldown,
 * daily cap, one run at a time, reuse of an existing insight) is enforced again
 * by the Edge Function and the database; this component only explains them and
 * keeps the manager from asking for something that would be refused.
 *
 * Next.js keeps a route mounted but hidden after you leave it, with its state.
 * So the body is rebuilt (fresh state, no old result) whenever the route is
 * hidden: coming back never shows a message from an earlier visit. A run that
 * was started before leaving is not cancelled; the page shows it as running when
 * the manager returns, and its draft appears when it is done.
 */
export function GenerateInsightButton(props: GenerateInsightButtonProps) {
  const [round, setRound] = useState(0);
  useEffect(() => () => setRound((current) => current + 1), []);
  return <GenerateInsightBody key={round} {...props} />;
}

function GenerateInsightBody({
  employeeId,
  reviewCount,
  hasInsight,
  upToDate = false,
  replacesDraft = false,
  approved = null,
  generation = IDLE_GENERATION,
}: GenerateInsightButtonProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const router = useRouter();
  const unsavedEdits = useUnsavedEdits();
  const [pending, startGenerating] = useTransition();
  const [result, setResult] = useState<GenerateInsightResult | null>(null);
  const [confirming, setConfirming] = useState(false);
  // A wait the server told us about after a refusal, and when we heard it.
  const [refusal, setRefusal] = useState<{ seconds: number; at: number } | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  // Set the instant a request starts and cleared when it ends. `disabled` is read
  // from state, which only changes on the next render, so two clicks delivered
  // before that render would both pass it. A ref changes immediately.
  const inFlight = useRef(false);

  // The cooldown the page reported, counted down here from the moment the page
  // arrived. A new render of the page (a new `asOf`) restarts it from the
  // database's own figure. `now` is only ever set from an event or a timer
  // callback, never while rendering.
  const [now, setNow] = useState(0);
  const [anchor, setAnchor] = useState<{ asOf: string; at: number } | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => {
      const at = Date.now();
      setAnchor({ asOf: generation.asOf, at });
      setNow(at);
    }, 0);
    return () => clearTimeout(timer);
  }, [generation.asOf]);
  const secondsLeft = (seconds: number, since: number) => Math.max(0, Math.ceil(seconds - (now - since) / 1000));
  const pageLeft = anchor !== null && anchor.asOf === generation.asOf ? secondsLeft(generation.cooldownSeconds, anchor.at) : generation.cooldownSeconds;
  const refusalLeft = refusal === null ? 0 : secondsLeft(refusal.seconds, refusal.at);
  const cooldownLeft = Math.max(pageLeft, refusalLeft);
  const counting = cooldownLeft > 0;
  useEffect(() => {
    if (!counting) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [counting]);

  // A run that is already going (started here earlier, or in another tab): look
  // again every few seconds until it ends, and once more when it would be presumed dead.
  const running = generation.phase === "running";
  useEffect(() => {
    if (!running) return;
    const poll = setInterval(() => router.refresh(), 4000);
    const expiry = setTimeout(() => router.refresh(), (generation.expiresInSeconds + 1) * 1000);
    return () => {
      clearInterval(poll);
      clearTimeout(expiry);
    };
  }, [running, generation.expiresInSeconds, generation.asOf, router]);

  useEffect(() => {
    if (confirming) cancelRef.current?.focus();
  }, [confirming]);

  const enoughReviews = reviewCount >= MIN_REVIEWS_FOR_INSIGHT;
  const blocked = {
    reviews: !enoughReviews,
    running: running || pending,
    cap: generation.capReached,
    cooldown: cooldownLeft > 0,
    upToDate,
  };
  const disabled = blocked.reviews || blocked.running || blocked.cap || blocked.cooldown || blocked.upToDate;

  function generate() {
    if (inFlight.current) return;
    inFlight.current = true;
    setResult(null);
    setConfirming(false);
    startGenerating(async () => {
      try {
        const outcome = await generateInsight({ employeeId });
        setResult(outcome);
        if (!outcome.ok) {
          if (outcome.error === "rate_limited" && outcome.retryAfterSeconds !== undefined) {
            const at = Date.now();
            setNow(at);
            setRefusal({ seconds: outcome.retryAfterSeconds, at });
          }
          // Somebody else's run, or a limit we did not know about: show what the page now says.
          if (outcome.error === "generation_in_progress" || outcome.error === "rate_limited") router.refresh();
        }
      } catch (error) {
        // Let Next.js control flow (a redirect to sign-in, for example) through.
        unstable_rethrow(error);
        setResult(generateFailure("unavailable"));
      } finally {
        inFlight.current = false;
      }
    });
  }

  function handleClick() {
    // A second click while a request runs does nothing. (Next.js would also queue
    // it, and the Edge Function would answer 409, but there is no reason to ask.)
    if (disabled || inFlight.current) return;
    // An out-of-date draft would be replaced: say so first, never silently.
    if (replacesDraft) {
      setResult(null);
      setConfirming(true);
      return;
    }
    generate();
  }

  const hint = !enoughReviews
    ? `Needs at least ${MIN_REVIEWS_FOR_INSIGHT} saved reviews. This employee has ${reviewCount}.`
    : running
      ? "A new insight is being generated for this employee."
      : upToDate
        ? "The reviews have not changed since the insight below was made, so a new one would say the same. Nothing to generate."
        : generation.capReached
          ? `You have used all ${generation.dailyCap} of today's generations. The allowance renews as earlier ones pass 24 hours.`
          : cooldownLeft > 0
            ? `Another insight can be generated in ${cooldownLeft} ${cooldownLeft === 1 ? "second" : "seconds"}.`
            : hasInsight
              ? replacesDraft
                ? "A review changed after the draft below was made. Generating a new insight replaces that draft."
                : "A review changed since the last insight. A new one can be generated from the current reviews."
              : `Uses up to the latest 12 of ${reviewCount} saved reviews.`;

  const allowance =
    generation.dailyCap > 0 ? ` This uses 1 of the ${generation.remainingToday} generation${generation.remainingToday === 1 ? "" : "s"} you have left today.` : "";

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" onClick={handleClick} disabled={disabled} aria-describedby={hintId} aria-busy={pending ? true : undefined}>
          {pending || running ? (
            <LoaderCircleIcon aria-hidden="true" data-icon="inline-start" className="animate-spin" />
          ) : (
            <SparklesIcon aria-hidden="true" data-icon="inline-start" />
          )}
          {pending || running ? "Generating…" : hasInsight ? "Generate again" : "Generate insights"}
        </Button>
        <p id={hintId} className="text-xs text-muted-foreground" data-testid="generate-hint">
          {hint}
        </p>
      </div>
      {confirming ? (
        <div
          role="alertdialog"
          aria-labelledby={`${id}-confirm-title`}
          aria-describedby={`${id}-confirm-body`}
          onKeyDown={(event) => {
            if (event.key === "Escape") setConfirming(false);
          }}
          className="flex flex-col gap-3 rounded-lg border border-border bg-accent px-4 py-3 text-accent-foreground"
        >
          <p id={`${id}-confirm-title`} className="text-sm font-semibold">
            Replace the current draft?
          </p>
          <div id={`${id}-confirm-body`} className="flex flex-col gap-1.5 text-sm">
            <p>
              A review changed after this draft was generated, so it can not be approved. A new draft will be generated from the current
              reviews and will replace it. The old draft, with any edits you have saved to it, can not be brought back.
            </p>
            {unsavedEdits ? (
              <p className="font-semibold" data-testid="unsaved-warning">
                You have edits that are not saved. They will be lost.
              </p>
            ) : null}
            {approved === null ? null : approved.stale ? (
              <p>
                The approved insight{approved.approvedOn ? ` from ${approved.approvedOn}` : ""} is out of date and is already hidden from the
                employee. They will see nothing until you approve the new one.
              </p>
            ) : (
              <p>
                The approved insight{approved.approvedOn ? ` from ${approved.approvedOn}` : ""} stays visible to the employee until you approve
                the new one.
              </p>
            )}
            <p>Nothing is shown to the employee until you approve the new draft.{allowance}</p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Button type="button" variant="destructive" onClick={generate} disabled={pending}>
              Replace draft
            </Button>
            <Button ref={cancelRef} type="button" variant="outline" onClick={() => setConfirming(false)} disabled={pending}>
              Keep editing
            </Button>
          </div>
        </div>
      ) : null}
      {pending ? (
        <p role="status" className="flex items-start gap-2 rounded-lg bg-accent px-3 py-2.5 text-sm text-accent-foreground">
          <LoaderCircleIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 animate-spin" />
          <span>Generating the insight. This can take up to a minute. You can stay on this page.</span>
        </p>
      ) : null}
      {!pending && result ? (
        result.ok ? (
          <p role="status" className="flex items-start gap-2 rounded-lg bg-success px-3 py-2.5 text-sm text-success-foreground">
            <InfoIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <span>{result.message}</span>
          </p>
        ) : (
          <p role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2.5 text-sm">
            <CircleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
            <span>{result.message}</span>
          </p>
        )
      ) : null}
    </div>
  );
}
