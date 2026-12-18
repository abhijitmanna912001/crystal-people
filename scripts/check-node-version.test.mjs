import assert from "node:assert/strict";
import test from "node:test";
import { checkNodeVersion, parseRange } from "./check-node-version.mjs";

const RANGE = ">=24.15.0 <25";
const ok = (version) => checkNodeVersion(version, RANGE).ok;

test("accepts 24.15.0 and newer 24.x releases", () => {
  for (const version of ["24.15.0", "24.15.1", "24.16.0", "24.24.0", "v24.99.99"]) {
    assert.equal(ok(version), true, version);
  }
});

test("rejects 24.x releases older than the minimum", () => {
  for (const version of ["24.0.0", "24.14.9", "24.14.99"]) {
    assert.equal(ok(version), false, version);
  }
});

test("rejects Node 23 and older", () => {
  for (const version of ["23.11.0", "22.20.0", "20.0.0"]) {
    assert.equal(ok(version), false, version);
  }
});

test("rejects Node 25 and newer", () => {
  for (const version of ["25.0.0", "25.1.0", "26.7.0", "30.0.0"]) {
    assert.equal(ok(version), false, version);
  }
});

test("rejects ranges and versions it cannot read", () => {
  assert.throws(() => parseRange(">=24.15.0"), /Cannot read engines\.node/);
  assert.throws(() => parseRange(undefined), /Cannot read engines\.node/);
  assert.throws(() => parseRange(">=24.15.0 <24"), /excludes every version/);
  assert.throws(() => checkNodeVersion("24.15", RANGE), /Cannot read Node version/);
});
