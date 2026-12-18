// The cost controls for AI insight generation, in ONE place.
//
// Read by the Edge Function (which passes them to the database function that
// enforces them) and by the manager's page (which shows the countdown and the
// day's usage). Changing a number here changes both, and is a code review, not
// configuration. Nothing else in the code base spells these numbers out.
//
// What counts as an attempt: every RUN the database recorded, whatever happened
// to it (saved, refused by the model, failed upstream, abandoned). A request that
// is answered before a run is recorded (not allowed, too few reviews, an existing
// insight for the same reviews, a run already in flight, a limit) makes no
// provider call and counts for nothing.

/** Minimum time between the START of two runs for the same employee. Failed runs count. */
export const COOLDOWN_SECONDS = 60;
/** Runs one manager may start in any 24 hours. Failed runs count. */
export const DAILY_CAP = 30;
/** A run still "running" after this long is presumed dead and may be replaced. */
export const STALE_RUN_SECONDS = 180;

// ---------------------------------------------------------------------------
// The time budget of one generation request, in ONE place.
//
// One clock covers everything: the Edge Function starts it when the request
// arrives, and every provider attempt, retry wait and the repair request must
// finish before GENERATION_DEADLINE_MS has passed. The deadline is absolute: no
// retry or repair moves it. After it, only the database cleanup remains
// (marking the run failed, or saving the draft), and each of those calls is
// itself capped at REST_REQUEST_TIMEOUT_MS.
//
//   0 s ──────────── 80 s ─────────── 100 s ─────── 110 s ─────── 120 s ──── 180 s
//   request starts   provider work    function's     the Server   route      a run is
//                    must be over     latest reply   Action gives maxDuration presumed
//                                     (worst case)   up waiting   (page.tsx)  dead
//
// What each number must satisfy (all checked by generation-budget.test.ts):
//   function's latest reply  = GENERATION_DEADLINE_MS + CLEANUP_RESERVE_MS
//   function's latest reply  < INVOKE_TIMEOUT_MS      the action hears the answer
//   INVOKE_TIMEOUT_MS        < the page's maxDuration the action, not the platform, ends the wait
//   function's latest reply  < STALE_RUN_SECONDS      a live run is never recovered as dead
//   function's latest reply  <= 150 s                 Supabase's documented request idle
//       timeout, and the free plan's wall-clock limit (docs: Edge Functions limits).
// Nothing here assumes a limit that is not documented. The Vercel limit for the
// page's maxDuration depends on the plan and is not read from code.
// ---------------------------------------------------------------------------

/** From the start of the request until all provider work (attempts, waits, repair) must be over. */
export const GENERATION_DEADLINE_MS = 80_000;
/** The longest one call to PostgREST or Auth may take before the function gives up on it. */
export const REST_REQUEST_TIMEOUT_MS = 10_000;
/**
 * After the deadline: at most two database calls, each taking its full timeout
 * (save the draft, then mark the run failed if the save fails; or just mark it
 * failed). The handler keeps that true: it skips the optional request-count write
 * and any repeat attempt to mark a run failed when they would not fit. Before the
 * model there are at most five calls (six with the run start), a bound that holds
 * because the deadline is measured from the start of the request, so slow calls
 * there take time from the model, never add to the total.
 */
export const CLEANUP_RESERVE_MS = 2 * REST_REQUEST_TIMEOUT_MS;
/** How long the Next.js Server Action waits for the function. Must stay below the page's `maxDuration`. */
export const INVOKE_TIMEOUT_MS = 110_000;
