/**
 * Turns a failed Supabase call into an Error that is safe to show or log.
 * Only the database error CODE is logged: never the query, the message (which
 * can quote values) or any user data.
 */
export function queryError(what: string, error: { code?: string | null }): Error {
  console.error(`Could not ${what} (database error ${error.code ?? "none"}).`);
  return new Error(`Could not ${what}.`);
}
