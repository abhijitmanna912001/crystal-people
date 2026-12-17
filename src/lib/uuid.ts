const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * True for text in the 8-4-4-4-12 hexadecimal form of a UUID. Ids arrive from
 * URLs and from the network, and Postgres answers a malformed uuid with an
 * error instead of "no rows", so they are checked before any query.
 */
export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}
