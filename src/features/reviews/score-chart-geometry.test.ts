import { describe, expect, it } from "vitest";

import type { HistoryPoint } from "@/features/reviews/performance-history";
import { BASELINE_Y, CHART, buildChartGeometry, xFor, yFor } from "@/features/reviews/score-chart-geometry";
import type { MonthKey } from "@/types/performance";

const reviewed = (month: MonthKey, overall: number): HistoryPoint => ({
  month,
  status: "reviewed",
  overall,
  scores: { outputQuality: 3, attendance: 3, teamwork: 3 },
});
const none = (month: MonthKey, status: "missing" | "pending"): HistoryPoint => ({
  month,
  status,
  overall: null,
  scores: null,
});

describe("scales", () => {
  it("puts 5 at the top of the plot and 1 on the baseline", () => {
    expect(yFor(5)).toBe(CHART.top);
    expect(yFor(1)).toBe(BASELINE_Y);
    expect(yFor(3)).toBeCloseTo((CHART.top + BASELINE_Y) / 2, 5);
  });

  it("clamps values outside 1 to 5 instead of drawing outside the plot", () => {
    expect(yFor(0)).toBe(BASELINE_Y);
    expect(yFor(9)).toBe(CHART.top);
  });

  it("spaces months evenly inside the plot, in order", () => {
    const xs = [0, 1, 2, 3].map((i) => xFor(i, 4));
    expect(xs[0]).toBeGreaterThan(CHART.left);
    expect(xs[3]).toBeLessThan(CHART.width - CHART.right);
    expect(xs[1] - xs[0]).toBeCloseTo(xs[3] - xs[2], 5);
    expect(xFor(0, 0)).toBe(CHART.left);
  });
});

describe("buildChartGeometry", () => {
  it("joins adjacent reviewed months with one line", () => {
    const g = buildChartGeometry([reviewed("2026-01", 3), reviewed("2026-02", 4), reviewed("2026-03", 5)]);
    expect(g.dots).toHaveLength(3);
    expect(g.segments).toHaveLength(1);
    expect(g.segments[0].startsWith("M")).toBe(true);
    expect(g.segments[0].match(/L/g)).toHaveLength(2);
    expect(g.markers).toEqual([]);
  });

  it("breaks the line at a missing month: no line crosses the gap", () => {
    const g = buildChartGeometry([
      reviewed("2026-01", 3),
      reviewed("2026-02", 3),
      none("2026-03", "missing"),
      reviewed("2026-04", 5),
      reviewed("2026-05", 5),
    ]);
    expect(g.dots).toHaveLength(4);
    expect(g.segments).toHaveLength(2); // Jan-Feb and Apr-May, nothing joining Feb to Apr
    expect(g.markers).toEqual([{ month: "2026-03", x: expect.any(Number), status: "missing" }]);
  });

  it("gives a month with no review no dot, so it can not read as a score", () => {
    const g = buildChartGeometry([none("2026-01", "missing"), reviewed("2026-02", 4)]);
    expect(g.dots.map((d) => d.month)).toEqual(["2026-02"]);
    expect(g.dots.some((d) => d.value === 0)).toBe(false);
  });

  it("draws no line for an isolated reviewed month, only its dot", () => {
    const g = buildChartGeometry([
      reviewed("2026-01", 3),
      none("2026-02", "missing"),
      reviewed("2026-03", 4),
      none("2026-04", "pending"),
    ]);
    expect(g.dots).toHaveLength(2);
    expect(g.segments).toEqual([]);
    expect(g.markers.map((m) => m.status)).toEqual(["missing", "pending"]);
  });

  it("handles no data and no reviews", () => {
    expect(buildChartGeometry([])).toMatchObject({ dots: [], segments: [], markers: [], slots: [] });
    const all = buildChartGeometry([none("2026-01", "missing"), none("2026-02", "pending")]);
    expect(all.dots).toEqual([]);
    expect(all.markers).toHaveLength(2);
  });

  it("returns a slot for every month and five ticks", () => {
    const g = buildChartGeometry([reviewed("2026-01", 3), none("2026-02", "missing")]);
    expect(g.slots.map((s) => s.month)).toEqual(["2026-01", "2026-02"]);
    expect(g.ticks.map((t) => t.value)).toEqual([1, 2, 3, 4, 5]);
  });
});
