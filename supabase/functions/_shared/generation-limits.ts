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
