// Converts between the app's "YYYY-MM" month keys and the first-of-month
// `date` values the database stores ("YYYY-MM-01"). Pure text handling: no
// Date object, so there is no time zone to get wrong.

import { isMonthKey } from "@/features/reviews/months";
import type { MonthKey } from "@/types/performance";

const FIRST_OF_MONTH_PATTERN = /^(\d{4}-(?:0[1-9]|1[0-2]))-01$/;

/** "2026-03" becomes "2026-03-01". Throws `RangeError` for anything that is not a month key. */
export function monthKeyToDate(month: string): string {
  if (!isMonthKey(month)) {
    throw new RangeError(`Not a "YYYY-MM" month: ${JSON.stringify(month)}`);
  }
  return `${month}-01`;
}

/**
 * "2026-03-01" becomes "2026-03". The database only stores first-of-month
 * dates, so any other text (a mid-month day, a timestamp, an empty value)
 * means bad data and throws `RangeError` instead of being guessed at.
 */
export function dateToMonthKey(date: string): MonthKey {
  const match = FIRST_OF_MONTH_PATTERN.exec(date);
  if (!match) {
    throw new RangeError(`Not a first-of-month "YYYY-MM-01" date: ${JSON.stringify(date)}`);
  }
  return match[1] as MonthKey;
}
