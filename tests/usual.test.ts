import { describe, expect, it } from "vitest";
import { detectLeaks, type LeakInput } from "@/lib/analytics/leakage";
import {
  USUAL_MIN_SHOWN,
  USUAL_SHOWN_ABOVE,
  USUAL_SHOWN_BELOW,
  baselinePeriods,
  categoryVsUsual,
  previousMonths,
  signedGap,
  usualBarLabel,
  usualBars,
  type UsualResult,
} from "@/lib/analytics/usual";
import { formatRM } from "@/lib/money";
import { row } from "./helpers";

const MONTH = "2026-10";
const DAY = 9;

/** Three earlier months, each: Eating Out RM 200 on the 3rd and RM 100 on the 20th, Groceries RM 300 on the 1st, Rent RM 1,000 on the 25th. */
const history = ["2026-07", "2026-08", "2026-09"].flatMap((m) => [
  row({ date: `${m}-01`, rm: 300, cat: "Groceries", nature: "need" }),
  row({ date: `${m}-03`, rm: 200, cat: "Eating Out" }),
  row({ date: `${m}-20`, rm: 100, cat: "Eating Out" }),
  row({ date: `${m}-25`, rm: 1000, cat: "Rent", nature: "need" }),
]);

/** This month by day 9: Eating Out RM 500 (three entries), Groceries RM 100, a new Subscriptions RM 60, no rent yet. */
const now = [
  row({ date: "2026-10-02", rm: 200, cat: "Eating Out" }),
  row({ date: "2026-10-04", rm: 150, cat: "Eating Out" }),
  row({ date: "2026-10-06", rm: 150, cat: "Eating Out" }),
  row({ date: "2026-10-03", rm: 100, cat: "Groceries", nature: "need" }),
  row({ date: "2026-10-02", rm: 60, cat: "Subscriptions" }),
];

const rows = [...history, ...now];
const byName = (r: UsualResult, name: string) => r.categories.find((c) => c.name === name)!;

describe("baselinePeriods", () => {
  it("takes the three months before, newest first", () => {
    expect(previousMonths(MONTH, 3)).toEqual(["2026-09", "2026-08", "2026-07"]);
    expect(baselinePeriods(rows, MONTH)).toEqual(["2026-09", "2026-08", "2026-07"]);
    expect(previousMonths("2026-01", 2)).toEqual(["2025-12", "2025-11"]);
  });

  it("never counts a month the data does not cover from day 1", () => {
    // Data starts on 15 Aug: August is half-recorded, so only September counts.
    const late = rows.filter((r) => r.date >= "2026-08-15");
    expect(baselinePeriods(late, MONTH)).toEqual(["2026-09"]);
  });
});

describe("categoryVsUsual", () => {
  const r = categoryVsUsual(rows, MONTH, DAY);

  it("compares days 1..day with the same days of each baseline month", () => {
    expect(r.ready).toBe(true);
    expect(r.baselines).toHaveLength(3);
    expect(byName(r, "Eating Out")).toMatchObject({ soFar: 50_000, usualByNow: 20_000, usualFull: 30_000, delta: 30_000, comparable: true, isNew: false });
    expect(byName(r, "Groceries")).toMatchObject({ soFar: 10_000, usualByNow: 30_000, usualFull: 30_000, delta: -20_000, comparable: true });
  });

  it("marks a category with nothing before as new, and not comparable", () => {
    expect(byName(r, "Subscriptions")).toMatchObject({ soFar: 6_000, usualByNow: 0, usualFull: 0, isNew: true, comparable: false });
  });

  it("does not judge a bill that normally lands later in the period", () => {
    // Rent: usually RM 1,000 a month but nothing by day 9, and nothing yet this month.
    expect(byName(r, "Rent")).toMatchObject({ soFar: 0, usualByNow: 0, usualFull: 100_000, delta: 0, comparable: false, isNew: false });
  });

  it("judges it once this month has already beaten a whole usual month", () => {
    const paidEarly = [...rows, row({ date: "2026-10-05", rm: 1200, cat: "Rent", nature: "need" })];
    expect(byName(categoryVsUsual(paidEarly, MONTH, DAY), "Rent")).toMatchObject({ soFar: 120_000, comparable: true });
  });

  it("leaves out income, system categories and transfers' categories", () => {
    const extra = [
      ...rows,
      row({ date: "2026-10-01", rm: 5000, type: "income", cat: "Salary" }),
      row({ date: "2026-09-01", rm: 5000, type: "income", cat: "Salary" }),
      row({ date: "2026-10-02", rm: 800, cat: "Transfer", isSystem: true }),
    ];
    const names = categoryVsUsual(extra, MONTH, DAY).categories.map((c) => c.name);
    expect(names).not.toContain("Salary");
    expect(names).not.toContain("Transfer");
  });

  it("ignores spending after the day reached", () => {
    const laterThisMonth = [...rows, row({ date: "2026-10-20", rm: 900, cat: "Eating Out" })];
    expect(byName(categoryVsUsual(laterThisMonth, MONTH, DAY), "Eating Out").soFar).toBe(50_000);
  });

  it("is not ready before day 5, or with fewer than two baseline months", () => {
    expect(categoryVsUsual(rows, MONTH, 4)).toMatchObject({ ready: false, categories: [] });
    const thin = rows.filter((x) => x.date >= "2026-09-01");
    expect(categoryVsUsual(thin, MONTH, DAY)).toMatchObject({ ready: false, categories: [] });
    expect(categoryVsUsual(rows, MONTH, 5).ready).toBe(true);
  });

  it("is not ready with no history at all", () => {
    expect(categoryVsUsual(now, MONTH, DAY)).toMatchObject({ ready: false, baselines: [] });
  });
});

describe("agrees with the category creep finding (one piece of maths)", () => {
  const input = (rs: typeof rows): LeakInput => ({
    rows: rs,
    today: "2026-10-09",
    categories: [],
    assumptions: { sp500ReturnPct: 7, horizonYears: 10 },
    cash: { unaccounted90: 0, withdrawn90: 0 },
  });

  it("flags exactly the categories the chart shows above usual by that much, with the chart's own figures", () => {
    const creep = detectLeaks(input(rows)).filter((i) => i.kind === "category_creep");
    expect(creep).toHaveLength(1);
    expect(creep[0].title).toMatch(/Eating Out/);
    const eating = byName(categoryVsUsual(rows, MONTH, DAY), "Eating Out");
    const text = creep[0].evidence.join(" | ");
    expect(text).toContain(formatRM(eating.soFar));
    expect(text).toContain(formatRM(Math.round(eating.usualByNow)));
    expect(creep[0].monthlySaving).toBe(eating.delta);
  });

  it("flags nothing when the chart has no category judged above usual by RM 50 and 25%", () => {
    const quiet = [...history, row({ date: "2026-10-03", rm: 210, cat: "Eating Out" }), row({ date: "2026-10-01", rm: 300, cat: "Groceries", nature: "need" })];
    expect(detectLeaks(input(quiet)).filter((i) => i.kind === "category_creep")).toEqual([]);
    const eating = byName(categoryVsUsual(quiet, MONTH, DAY), "Eating Out");
    expect(eating.delta).toBe(1_000); // above, but under the finding's thresholds: the chart may draw it, the finding stays quiet
  });
});

/** A hand-made result, so the chart's choices can be tested without building rows. */
const cat = (name: string, delta: number, over: Partial<UsualResult["categories"][number]> = {}): UsualResult["categories"][number] => ({
  id: name.length,
  name,
  soFar: Math.max(0, delta) + 10_000,
  usualByNow: 10_000,
  usualFull: 20_000,
  delta,
  comparable: true,
  isNew: false,
  ...over,
});
const result = (categories: UsualResult["categories"], over: Partial<UsualResult> = {}): UsualResult => ({ baselines: ["a", "b", "c"], day: 14, ready: true, categories, ...over });

describe("usualBars", () => {
  it("shows the 5 biggest above and the 3 biggest below, biggest first", () => {
    const cats = [
      ...[10, 20, 30, 40, 50, 60, 70].map((k) => cat(`Up${k}`, k * 1_000)),
      ...[5, 15, 25, 35].map((k) => cat(`Dn${k}`, -k * 1_000)),
    ];
    const bars = usualBars(result(cats));
    expect(USUAL_SHOWN_ABOVE).toBe(5);
    expect(USUAL_SHOWN_BELOW).toBe(3);
    expect(bars.above.map((b) => b.name)).toEqual(["Up70", "Up60", "Up50", "Up40", "Up30"]);
    expect(bars.below.map((b) => b.name)).toEqual(["Dn35", "Dn25", "Dn15"]);
  });

  it("uses one scale for both sides: the longest gap is the full half-track", () => {
    const bars = usualBars(result([cat("Up", 20_000), cat("Down", -10_000), cat("Small", 5_000)]));
    expect(bars.scale).toBe(20_000);
    expect(bars.above[0].halfPct).toBe(100);
    expect(bars.below[0].halfPct).toBe(50);
    expect(bars.above[1].halfPct).toBe(25);
    expect(bars.below[0].side).toBe("below");
  });

  it("leaves out gaps under RM 5 and categories too thin to judge, but keeps a new one", () => {
    expect(USUAL_MIN_SHOWN).toBe(500);
    const bars = usualBars(
      result([
        cat("Tiny", 499),
        cat("Edge", 500),
        cat("Late bill", 90_000, { comparable: false }),
        cat("Fresh", 6_000, { isNew: true, comparable: false, usualByNow: 0, usualFull: 0 }),
      ]),
    );
    expect(bars.above.map((b) => b.name)).toEqual(["Fresh", "Edge"]);
  });

  it("shows nothing when not ready, when no category is comparable, or when every gap is tiny", () => {
    expect(usualBars(result([cat("Up", 20_000)], { ready: false }))).toMatchObject({ above: [], below: [] });
    expect(usualBars(result([cat("Fresh", 6_000, { isNew: true, comparable: false })]))).toMatchObject({ above: [], below: [] });
    expect(usualBars(result([cat("Flat", 100)]))).toMatchObject({ above: [], below: [] });
    expect(usualBars(result([]))).toMatchObject({ above: [], below: [], scale: 1 });
  });

  it("works end to end on the rows", () => {
    const bars = usualBars(categoryVsUsual(rows, MONTH, DAY));
    expect(bars.above.map((b) => b.name)).toEqual(["Eating Out", "Subscriptions"]);
    expect(bars.below.map((b) => b.name)).toEqual(["Groceries"]);
    expect(bars.above[0].halfPct).toBe(100);
  });
});

describe("words", () => {
  it("prints the gap with a real sign", () => {
    expect(signedGap(21_000)).toMatch(/^\+RM\s210$/);
    expect(signedGap(-8_500)).toMatch(/^−RM\s85$/);
  });

  it("says the direction in words for a screen reader", () => {
    const [up] = usualBars(result([cat("Eating Out", 21_000)])).above;
    const [down] = usualBars(result([cat("Groceries", -8_000)])).below;
    expect(usualBarLabel(up, "cycle", 14)).toMatch(/^Eating Out: RM\s210\.00 above your usual by day 14\./);
    expect(usualBarLabel(up, "cycle", 14)).toMatch(/See the entries$/);
    expect(usualBarLabel(down, "month", 14)).toMatch(/below your usual/);
    expect(usualBarLabel(down, "month", 14, false)).not.toMatch(/See the entries/);
    const fresh = usualBars(result([cat("Gym", 6_000, { isNew: true, comparable: false }), cat("Eating Out", 21_000)])).above.find((b) => b.isNew)!;
    expect(usualBarLabel(fresh, "cycle", 14)).toMatch(/new this cycle/);
  });
});
