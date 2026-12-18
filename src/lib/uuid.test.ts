import { describe, expect, it } from "vitest";

import { isUuid } from "./uuid";

describe("isUuid", () => {
  it.each([
    "e0000000-0000-4000-8000-000000000013",
    "A0000000-0000-4000-8000-00000000000F",
    "00000000-0000-0000-0000-000000000000",
  ])("accepts %s", (value) => {
    expect(isUuid(value)).toBe(true);
  });

  it.each([
    "",
    "emp-013",
    "e0000000-0000-4000-8000-00000000001",
    "e0000000-0000-4000-8000-0000000000133",
    "e0000000000040008000000000000013",
    "g0000000-0000-4000-8000-000000000013",
    " e0000000-0000-4000-8000-000000000013",
    "e0000000-0000-4000-8000-000000000013\n",
    "e0000000-0000-4000-8000-000000000013'; drop table employees; --",
    "../e0000000-0000-4000-8000-000000000013",
  ])("rejects %j", (value) => {
    expect(isUuid(value)).toBe(false);
  });

  it.each([undefined, null, 13, {}, [], ["e0000000-0000-4000-8000-000000000013"], true])(
    "rejects the non-string %j",
    (value) => {
      expect(isUuid(value)).toBe(false);
    },
  );
});
