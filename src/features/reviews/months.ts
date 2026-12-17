// Pure helpers for "YYYY-MM" month keys. Nothing here reads the clock or the
// user's locale, so results are identical on the server, in the browser and
// in tests.

import type { MonthKey } from "@/types/performance";

const MONTH_KEY_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

export type ParsedMonth = { year: number; month: number };

/** True when `value` is exactly "YYYY-MM" with a month from 01 to 12. */
export function isMonthKey(value: string): value is MonthKey {
  return MONTH_KEY_PATTERN.test(value);
}

/** Splits a month key into numbers. Returns `null` for invalid text. */
export function parseMonthKey(value: string): ParsedMonth | null {
  const match = MONTH_KEY_PATTERN.exec(value);
  if (!match) return null;
  return { year: Number(match[1]), month: Number(match[2]) };
}

/** Builds a month key. Throws `RangeError` for a year outside 0-9999 or a month outside 1-12. */
export function toMonthKey(year: number, month: number): MonthKey {
  if (!Number.isInteger(year) || year < 0 || year > 9999) {
    throw new RangeError(`Year must be an integer from 0 to 9999, got ${year}`);
  }
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new RangeError(`Month must be an integer from 1 to 12, got ${month}`);
  }
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}` as MonthKey;
}

function parseOrThrow(key: string): ParsedMonth {
  const parsed = parseMonthKey(key);
  if (!parsed) throw new RangeError(`Invalid month key: "${key}"`);
  return parsed;
}

/** Months since year 0, so month arithmetic is a plain subtraction. */
function toIndex(key: MonthKey): number {
  const { year, month } = parseOrThrow(key);
  return year * 12 + (month - 1);
}

function fromIndex(index: number): MonthKey {
  return toMonthKey(Math.floor(index / 12), (index % 12) + 1);
}

/** "2025-06" becomes "June 2025". Throws `RangeError` for an invalid key. */
export function formatMonth(key: MonthKey): string {
  const { year, month } = parseOrThrow(key);
  return `${MONTH_NAMES[month - 1]} ${year}`;
}

/** "2025-06" becomes "Jun 2025", for tight spaces such as chart axes. */
export function formatMonthShort(key: MonthKey): string {
  const { year, month } = parseOrThrow(key);
  return `${MONTH_NAMES[month - 1].slice(0, 3)} ${year}`;
}

/** Negative when `a` is earlier, zero when equal, positive when later. */
export function compareMonths(a: MonthKey, b: MonthKey): number {
  return toIndex(a) - toIndex(b);
}

/** Returns a new array sorted oldest first. */
export function sortMonths(keys: readonly MonthKey[]): MonthKey[] {
  return [...keys].sort(compareMonths);
}

export function previousMonth(key: MonthKey): MonthKey {
  return fromIndex(toIndex(key) - 1);
}

export function nextMonth(key: MonthKey): MonthKey {
  return fromIndex(toIndex(key) + 1);
}

/** Signed number of months from `from` to `to`. ("2025-01", "2025-06") is 5. */
export function monthsBetween(from: MonthKey, to: MonthKey): number {
  return toIndex(to) - toIndex(from);
}

/** Every month from `start` to `end`, inclusive. Empty when `start` is after `end`. */
export function monthRange(start: MonthKey, end: MonthKey): MonthKey[] {
  const first = toIndex(start);
  const last = toIndex(end);
  const months: MonthKey[] = [];
  for (let index = first; index <= last; index += 1) {
    months.push(fromIndex(index));
  }
  return months;
}
