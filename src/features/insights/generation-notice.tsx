import { ActivityIcon, CircleAlertIcon, LoaderCircleIcon } from "lucide-react";
import type { GenerationState } from "./generation-status";

// What the manager is told about generation for this employee, apart from the
// button itself: a run in progress, a run that did not finish or failed (in fixed
// words, never an error message), and the day's usage. Renders on the server.
//
// It never implies something is running unless the database says a run is still
// young enough to be alive. A run still marked "running" past the limit is
// described as stopped, which is what the next request will make it.
const nf = new Intl.NumberFormat("en-US");
const time = (iso: string): string =>
  new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(new Date(iso)) + " UTC";
const duration = (ms: number): string => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

export function GenerationNotice({ generation }: { generation: GenerationState }) {
  const { last } = generation;
  return (
    <div className="flex flex-col gap-2" data-testid="generation-notice">
      {generation.phase === "running" ? (
        <p role="status" className="flex items-start gap-2 rounded-lg bg-accent px-3 py-2.5 text-sm text-accent-foreground" data-testid="generation-running">
          <LoaderCircleIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 animate-spin" />
          <span>
            An insight is being generated for this employee. It started {generation.runningForSeconds} seconds ago. This page updates when it
            finishes, and you can leave and come back.
          </span>
        </p>
      ) : null}
      {last !== null && generation.phase !== "running" && (last.outcome === "failed" || last.outcome === "stopped") ? (
        <p role="status" className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2.5 text-sm" data-testid="generation-failed">
          <CircleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
          <span>
            {last.outcome === "stopped" ? "The last attempt did not finish." : "The last attempt failed."} {last.explanation} It counts towards today&apos;s
            limit. {generation.cooldownSeconds > 0 ? "You can try again shortly." : "You can try again."}
          </span>
        </p>
      ) : null}
      <details className="text-xs text-muted-foreground" data-testid="generation-usage">
        <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
          <ActivityIcon aria-hidden="true" className="size-3.5" />
          <span className="font-medium">
            Generation usage: {generation.attemptsToday} of {generation.dailyCap} today
          </span>
        </summary>
        <dl className="mt-2 grid max-w-xl grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          <dt>Your generations in the last 24 hours</dt>
          <dd>
            {generation.attemptsToday} of {generation.dailyCap} ({generation.remainingToday} left
            {generation.usage.failed > 0 ? `, ${generation.usage.failed} failed` : ""})
          </dd>
          <dt>Tokens in the last 24 hours</dt>
          <dd>
            {nf.format(generation.usage.inputTokens)} in, {nf.format(generation.usage.outputTokens)} out
          </dd>
          <dt>Requests to the AI service</dt>
          <dd>{nf.format(generation.usage.providerRequests)}</dd>
          {last !== null ? (
            <>
              <dt>Last attempt for this employee</dt>
              <dd>
                {time(last.startedAt)}:{" "}
                {last.outcome === "succeeded" ? "saved" : last.outcome === "running" ? "in progress" : last.outcome === "stopped" ? "stopped" : "failed"}
                {last.latencyMs !== null ? `, ${duration(last.latencyMs)}` : ""}
                {last.providerRequests !== null ? `, ${last.providerRequests} request${last.providerRequests === 1 ? "" : "s"}` : ""}
                {last.inputTokens !== null && last.outputTokens !== null ? `, ${nf.format(last.inputTokens)} in / ${nf.format(last.outputTokens)} out` : ""}
              </dd>
            </>
          ) : null}
        </dl>
        <p className="mt-2 max-w-xl">Counts, tokens and timings only. Review text and generated wording are never shown here.</p>
      </details>
    </div>
  );
}
