import { describe, expect, it } from "vitest";
import { barPercent, KIND_ICON, rankInsights, SEVERITY_VISUAL, topLine, topShares } from "@/lib/analytics/insight-visual";
import type { Insight, InsightKind, Severity } from "@/lib/analytics/leakage";

const make = (id: string, monthlyRm: number, severity: Severity = "medium", kind: InsightKind = "category_creep"): Insight => ({
  id,
  kind,
  severity,
  title: `Finding ${id}`,
  evidence: [],
  suggestion: "",
  monthlySaving: monthlyRm * 100,
  annualSaving: monthlyRm * 1200,
  investedValue: 0,
});

// Every kind the detector can produce. A new kind added to the type without a line here fails the type check below,
// and one without an icon fails the "covers every kind" test.
const ALL_KINDS: Record<InsightKind, true> = {
  category_creep: true,
  small_frequent: true,
  subscriptions: true,
  over_budget: true,
  wants_heavy: true,
  spike: true,
  weekend: true,
  cash_unaccounted: true,
  planning_gap: true,
  savings_drawdown: true,
  savings_spending: true,
};

describe("KIND_ICON", () => {
  it("has an icon for every kind of finding", () => {
    for (const kind of Object.keys(ALL_KINDS)) expect(KIND_ICON[kind as InsightKind], kind).toBeTruthy();
    expect(Object.keys(KIND_ICON).sort()).toEqual(Object.keys(ALL_KINDS).sort());
  });
});

describe("SEVERITY_VISUAL", () => {
  it("gives each severity its own word and its own shape", () => {
    const sevs = Object.values(SEVERITY_VISUAL);
    expect(new Set(sevs.map((s) => s.shape)).size).toBe(3);
    expect(new Set(sevs.map((s) => s.label)).size).toBe(3);
    expect(SEVERITY_VISUAL.high).toMatchObject({ label: "Heads up", shape: "triangle" });
    expect(SEVERITY_VISUAL.medium).toMatchObject({ label: "Worth a look", shape: "circle" });
    expect(SEVERITY_VISUAL.low).toMatchObject({ label: "Good to know", shape: "diamond" });
  });
});

describe("rankInsights", () => {
  it("puts the biggest monthly saving first, then the findings with no figure", () => {
    const list = [make("none-high", 0, "high"), make("small", 38), make("big", 140), make("mid", 62)];
    expect(rankInsights(list).map((i) => i.id)).toEqual(["big", "mid", "small", "none-high"]);
  });

  it("orders findings with no saving by severity, high before medium before low", () => {
    const list = [make("a-low", 0, "low"), make("b-high", 0, "high"), make("c-med", 0, "medium")];
    expect(rankInsights(list).map((i) => i.id)).toEqual(["b-high", "c-med", "a-low"]);
  });

  it("breaks a tie in the saving by severity, then by id, whatever order they arrive in", () => {
    const list = [make("z", 50, "low"), make("b", 50, "medium"), make("a", 50, "medium"), make("m", 50, "high")];
    const expected = ["m", "a", "b", "z"];
    expect(rankInsights(list).map((i) => i.id)).toEqual(expected);
    expect(rankInsights([...list].reverse()).map((i) => i.id)).toEqual(expected);
  });

  it("does not change its input", () => {
    const list = [make("a", 1), make("b", 9)];
    rankInsights(list);
    expect(list.map((i) => i.id)).toEqual(["a", "b"]);
  });

  it("handles nothing and one finding", () => {
    expect(rankInsights([])).toEqual([]);
    expect(rankInsights([make("only", 0, "low")]).map((i) => i.id)).toEqual(["only"]);
  });
});

describe("topShares", () => {
  const list = [make("a", 140), make("b", 62), make("c", 54), make("d", 38)];

  it("shares the headline total between the headline findings, biggest first, adding up to 1", () => {
    const shares = topShares(["c", "a", "b"], list);
    expect(shares.map((s) => s.id)).toEqual(["a", "b", "c"]);
    expect(shares[0].share).toBeCloseTo(140 / 256, 10);
    expect(shares[1].share).toBeCloseTo(62 / 256, 10);
    expect(shares[2].share).toBeCloseTo(54 / 256, 10);
    expect(shares.reduce((s, p) => s + p.share, 0)).toBe(1);
  });

  it("ignores findings outside the headline and ids that match nothing", () => {
    const shares = topShares(["a", "ghost"], list);
    expect(shares).toEqual([{ id: "a", share: 1 }]);
  });

  it("ignores a headline id whose finding carries no saving", () => {
    expect(topShares(["a", "zero"], [...list, make("zero", 0)])).toEqual([{ id: "a", share: 1 }]);
  });

  it("is empty when there is nothing to share", () => {
    expect(topShares([], list)).toEqual([]);
    expect(topShares(["a"], [])).toEqual([]);
    expect(topShares(["zero"], [make("zero", 0)])).toEqual([]);
  });

  it("still adds up to exactly 1 when the thirds do not divide evenly", () => {
    const thirds = [make("x", 1), make("y", 1), make("z", 1)];
    const total = topShares(["x", "y", "z"], thirds).reduce((s, p) => s + p.share, 0);
    expect(total).toBe(1);
  });
});

describe("barPercent", () => {
  it("scales to the largest saving, with a floor for a tiny one and nothing for none", () => {
    expect(barPercent(14_000, 14_000)).toBe(100);
    expect(barPercent(6_200, 14_000)).toBe(44);
    expect(barPercent(100, 14_000)).toBe(4);
    expect(barPercent(0, 14_000)).toBe(0);
    expect(barPercent(500, 0)).toBe(0);
  });
});

describe("topLine", () => {
  it("says top N of M when there are more findings than the headline counts", () => {
    expect(topLine(3, 5, 307_200)).toMatch(/^Top 3 of 5 findings, about RM\s3,072 a year\. They overlap, so it is a ceiling\.$/);
  });

  it("does not call one finding an overlap", () => {
    expect(topLine(1, 1, 12_000)).toMatch(/^1 finding, about RM\s120 a year\.$/);
    expect(topLine(1, 4, 12_000)).toMatch(/^The biggest of 4 findings, about RM\s120 a year\.$/);
  });

  it("says all when every finding is counted", () => {
    expect(topLine(2, 2, 24_000)).toMatch(/^All 2 findings, about RM\s240 a year\. They overlap/);
  });
});
