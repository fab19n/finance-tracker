import { describe, expect, it } from "vitest";
import { detectLeaks } from "@/lib/analytics/leakage";
import {
  MIN_WEEK_ENTRIES,
  MIN_WEEK_SPEND,
  PEAK_RATIO,
  cycleWeeks,
  earliestDate,
  isEverydaySpend,
  weekdayExcludeKeys,
  weekdayProfile,
} from "@/lib/analytics/weekday";
import type { FlowRow } from "@/lib/analytics/summary";
import { row } from "./helpers";

// 2026-12-09 is a Wednesday. The 60-day window is 2026-10-11 (Sun) to 2026-12-09.
const TODAY = "2026-12-09";
const NONE = new Set<string>();
const MS_DAY = 86_400_000;
const dateAt = (i: number) => new Date(Date.parse("2026-10-11") + i * MS_DAY).toISOString().slice(0, 10);
/** 0 = Monday ... 6 = Sunday. */
const dow = (iso: string) => (new Date(Date.parse(iso)).getUTCDay() + 6) % 7;

/** One entry a day over the whole window, `rm(weekdayIndex)` ringgit each. */
function daily(rm: (w: number) => number, extra: Partial<Parameters<typeof row>[0]> = {}): FlowRow[] {
  return Array.from({ length: 60 }, (_, i) => row({ date: dateAt(i), rm: rm(dow(dateAt(i))), item: `Meal ${i}`, ...extra }));
}

describe("weekdayProfile", () => {
  it("averages by the number of that weekday in the window, Monday first", () => {
    const p = weekdayProfile(daily((w) => 10 + w), { today: TODAY, excludeKeys: NONE })!;
    expect(p.avg).toEqual([1000, 1100, 1200, 1300, 1400, 1500, 1600]);
    // 60 days from Sun 11 Oct: eight whole weeks, then Sun, Mon, Tue and Wed again.
    expect(p.counts).toEqual([9, 9, 9, 8, 8, 8, 9]);
    expect(p.counts.reduce((s, n) => s + n, 0)).toBe(60);
    expect(p.windowDays).toBe(60);
    expect(p.from).toBe("2026-10-11");
  });

  it("divides by every such weekday, including days with no spending", () => {
    // Only Fridays have spending (RM 80 each): the Friday average is RM 80, the others RM 0, and every day still counts.
    const fridays = Array.from({ length: 60 }, (_, i) => dateAt(i)).filter((d) => dow(d) === 4);
    const rows = [row({ date: "2026-10-11", rm: 0.01, item: "Start" }), ...fridays.map((d) => row({ date: d, rm: 80, item: "Dinner" }))];
    const p = weekdayProfile(rows, { today: TODAY, excludeKeys: NONE })!;
    expect(p.avg[4]).toBe(8000);
    expect(p.avg[0]).toBe(0);
    // Sunday holds the one-sen entry of the first day over its 9 Sundays.
    expect(p.avg[6]).toBe(0);
    expect(p.counts[4]).toBe(fridays.length);
  });

  it("finds the peak and says so only when it is clearly above the other six", () => {
    const spiky = weekdayProfile(daily((w) => (w === 4 ? 94 : 40)), { today: TODAY, excludeKeys: NONE })!;
    expect(spiky.peak).toEqual({ index: 4, avg: 9400 });
    expect(spiky.ratio).toBeCloseTo(94 / 40, 5);
    expect(spiky.peakClear).toBe(true);

    const flat = weekdayProfile(daily((w) => 40 + (w === 2 ? 4 : 0)), { today: TODAY, excludeKeys: NONE })!;
    expect(flat.peak.index).toBe(2);
    expect(flat.ratio).toBeLessThan(PEAK_RATIO);
    expect(flat.peakClear).toBe(false);
  });

  it("does not call a single big purchase a weekday habit", () => {
    // RM 20 a day for the whole window, plus one RM 600 purchase on one Thursday: a spike, not "Thursdays cost more".
    const thursday = Array.from({ length: 60 }, (_, i) => dateAt(i)).find((d) => dow(d) === 3)!;
    const rows = [...daily(() => 20), row({ date: thursday, rm: 600, item: "Phone" })];
    const p = weekdayProfile(rows, { today: TODAY, excludeKeys: NONE })!;
    expect(p.peak.index).toBe(3);
    expect(p.ratio!).toBeGreaterThan(PEAK_RATIO);
    expect(p.peakClear).toBe(false);
  });

  it("does not call out a peak that is only a few ringgit", () => {
    const p = weekdayProfile(daily((w) => (w === 4 ? 4 : 1)), { today: TODAY, excludeKeys: NONE })!;
    expect(p.ratio).toBeCloseTo(4, 5);
    expect(p.peakClear).toBe(false);
  });

  it("has no ratio when every other day is zero, and the earliest weekday wins a tie", () => {
    const fridays = Array.from({ length: 60 }, (_, i) => dateAt(i)).filter((d) => dow(d) === 4);
    const rows = [row({ date: "2026-10-11", rm: 0, item: "Start" }), ...fridays.map((d) => row({ date: d, rm: 50, item: "Dinner" }))];
    const p = weekdayProfile(rows, { today: TODAY, excludeKeys: NONE })!;
    expect(p.peak.index).toBe(4);
    expect(p.ratio).toBeNull();
    expect(p.peakClear).toBe(false);

    const tied = weekdayProfile(daily(() => 20), { today: TODAY, excludeKeys: NONE })!;
    expect(tied.peak.index).toBe(0);
  });

  it("hatches the weekend and reports the finding's own pooled ratio", () => {
    const p = weekdayProfile(daily((w) => (w >= 5 ? 60 : 30)), { today: TODAY, excludeKeys: NONE })!;
    expect(p.weekendHatched).toBe(true);
    expect(p.weekend.ratio).toBeCloseTo(2, 5);
    expect(p.weekend.avg).toBe(6000);
    expect(p.weekend.weekdayAvg).toBe(3000);
  });

  it("scales the bars from zero to the tallest", () => {
    const p = weekdayProfile(daily((w) => 10 + w), { today: TODAY, excludeKeys: NONE })!;
    expect(p.scale).toBe(1600);
  });

  it("leaves out bills, regular payments, transfers' system rows and income, as the weekend finding does", () => {
    const base = daily(() => 20);
    const noise: FlowRow[] = [
      row({ date: dateAt(30), rm: 500, item: "Rent" }),
      row({ date: dateAt(31), rm: 500, item: "RENT " }),
      row({ date: dateAt(32), rm: 900, item: "Cash gap", isSystem: true }),
      row({ date: dateAt(33), rm: 5000, type: "income", cat: "Salary" }),
    ];
    const keys = weekdayExcludeKeys([...base, ...noise], TODAY, ["rent"]);
    const p = weekdayProfile([...base, ...noise], { today: TODAY, excludeKeys: keys })!;
    expect(p.avg).toEqual([2000, 2000, 2000, 2000, 2000, 2000, 2000]);
    // ...and without the exclusion the rent would show.
    const loud = weekdayProfile([...base, ...noise], { today: TODAY, excludeKeys: NONE })!;
    expect(loud.avg.some((v) => v > 2000)).toBe(true);
  });

  it("uses the detector's regular payments as well as the bill names", () => {
    const rows = [
      ...daily(() => 20),
      row({ date: "2026-10-20", rm: 55, item: "Streaming" }),
      row({ date: "2026-11-19", rm: 55, item: "Streaming" }),
      row({ date: "2026-12-19", rm: 55, item: "Streaming" }),
    ];
    const keys = weekdayExcludeKeys(rows, "2026-12-31", []);
    expect(keys.has("streaming")).toBe(true);
    expect(isEverydaySpend(rows[rows.length - 1], keys)).toBe(false);
    expect(isEverydaySpend(rows[0], keys)).toBe(true);
  });

  it("starts the window on the first everyday expense and ignores older entries", () => {
    const old = row({ date: "2026-08-01", rm: 900, item: "Old trip" });
    const p = weekdayProfile([old, ...daily(() => 20)], { today: TODAY, excludeKeys: NONE })!;
    expect(p.from).toBe("2026-10-11");
    expect(p.avg).toEqual([2000, 2000, 2000, 2000, 2000, 2000, 2000]);
  });

  it("starts at the first entry when the data is younger than 60 days", () => {
    const rows = Array.from({ length: 35 }, (_, i) => row({ date: dateAt(25 + i), rm: 10, item: `m${i}` }));
    const p = weekdayProfile(rows, { today: TODAY, excludeKeys: NONE })!;
    expect(p.from).toBe(dateAt(25));
    expect(p.windowDays).toBe(35);
    expect(p.counts.reduce((s, n) => s + n, 0)).toBe(35);
  });

  it("shows nothing with under 28 days between the first entry and today, or without spending", () => {
    const young = Array.from({ length: 28 }, (_, i) => row({ date: dateAt(32 + i), rm: 10, item: `m${i}` }));
    expect(weekdayProfile(young, { today: TODAY, excludeKeys: NONE })).toBeNull(); // 27 days between
    const enough = Array.from({ length: 29 }, (_, i) => row({ date: dateAt(31 + i), rm: 10, item: `m${i}` }));
    expect(weekdayProfile(enough, { today: TODAY, excludeKeys: NONE })).not.toBeNull(); // 28 days between
    expect(weekdayProfile([], { today: TODAY, excludeKeys: NONE })).toBeNull();
    expect(weekdayProfile([row({ date: dateAt(1), rm: 9000, type: "income", cat: "Salary" })], { today: TODAY, excludeKeys: NONE })).toBeNull();
  });

  it("shows nothing when weekdays have no spending at all (the finding's own gate)", () => {
    const weekendOnly = daily((w) => (w >= 5 ? 20 : 0)).filter((r) => r.amount > 0);
    expect(weekdayProfile(weekendOnly, { today: TODAY, excludeKeys: NONE })).toBeNull();
  });

  it("agrees with the 'Weekends cost you Nx a weekday' finding", () => {
    const rows = daily((w) => (w >= 5 ? 65 : 30));
    const insight = detectLeaks({
      rows,
      today: TODAY,
      categories: [],
      assumptions: { sp500ReturnPct: 8, horizonYears: 10 },
      cash: { unaccounted90: 0, withdrawn90: 0 },
    }).find((i) => i.kind === "weekend");
    const p = weekdayProfile(rows, { today: TODAY, excludeKeys: weekdayExcludeKeys(rows, TODAY) })!;
    expect(insight).toBeDefined();
    expect(insight!.title).toBe(`Weekends cost you ${p.weekend.ratio.toFixed(1)}x a weekday`);
    expect(insight!.evidence[0]).toContain(`${(p.weekend.avg / 100).toFixed(2)}`);
  });

  it("agrees with the finding on thin data too (both say nothing)", () => {
    const rows = Array.from({ length: 20 }, (_, i) => row({ date: dateAt(40 + i), rm: 50, item: `m${i}` }));
    const insight = detectLeaks({
      rows,
      today: TODAY,
      categories: [],
      assumptions: { sp500ReturnPct: 8, horizonYears: 10 },
      cash: { unaccounted90: 0, withdrawn90: 0 },
    }).find((i) => i.kind === "weekend");
    expect(insight).toBeUndefined();
    expect(weekdayProfile(rows, { today: TODAY, excludeKeys: NONE })).toBeNull();
  });
});

describe("earliestDate", () => {
  it("finds the oldest date in any order", () => {
    expect(earliestDate([{ date: "2026-03-02" }, { date: "2026-01-09" }, { date: "2026-02-01" }])).toBe("2026-01-09");
    expect(earliestDate([])).toBeNull();
  });
});

// --- cycle weeks ------------------------------------------------------------------

/** Rows already keyed to a cycle named `key` (the day of the month = the day since payday). */
const keyed = (key: string, days: Record<number, number>, item = "Lunch") =>
  Object.entries(days).map(([d, rm]) => row({ date: `${key}-${String(d).padStart(2, "0")}`, rm, item: `${item} ${key}-${d}` }));

/** Eight entries, RM 100 each, two in every week: 25% each. */
const EVEN = { 1: 100, 2: 100, 8: 100, 9: 100, 15: 100, 16: 100, 22: 100, 23: 100 };

const OPTS = { nowMonth: "2026-12", excludeKeys: NONE, dataStart: "2026-01-01" };

describe("cycleWeeks", () => {
  it("splits one complete cycle into the four weeks, adding up to 100", () => {
    const rows = keyed("2026-11", { 1: 100, 5: 80, 8: 100, 14: 70, 15: 100, 21: 30, 22: 60, 30: 60 });
    // Weeks: 180, 170, 130, 120 of 600.
    const w = cycleWeeks(rows, OPTS)!;
    expect(w.cycles).toBe(1);
    expect(w.weeks.map((x) => x.share)).toEqual([30, 28, 22, 20]);
    expect(w.weeks.reduce((s, x) => s + x.share, 0)).toBe(100);
    expect(w.weeks.map((x) => x.range)).toEqual(["1-7", "8-14", "15-21", "22-end"]);
    expect(w.weeks.map((x) => x.label)).toEqual(["W1", "W2", "W3", "W4"]);
  });

  it("puts days 29 to 31 in the last week", () => {
    const rows = keyed("2026-10", { 3: 50, 4: 50, 10: 50, 11: 50, 17: 50, 18: 50, 22: 25, 23: 25, 29: 25, 31: 25 });
    expect(cycleWeeks(rows, OPTS)!.weeks.map((x) => x.share)).toEqual([25, 25, 25, 25]);
  });

  it("rounds so the shares always total exactly 100 (the earlier week takes a tie)", () => {
    const rows = keyed("2026-11", { 1: 40, 2: 40, 3: 40, 8: 40, 9: 40, 10: 40, 15: 60, 16: 60 });
    const w = cycleWeeks(rows, OPTS)!;
    expect(w.weeks.map((x) => x.share)).toEqual([34, 33, 33, 0]);
    expect(w.weeks.reduce((s, x) => s + x.share, 0)).toBe(100);
  });

  it("pools up to the latest three complete cycles and skips the one in progress", () => {
    const cycle = { 1: 100, 2: 50, 8: 100, 15: 100, 22: 100 };
    const rows = [
      ...keyed("2026-12", { 1: 900, 2: 900 }), // in progress: left out
      ...keyed("2026-11", cycle),
      ...keyed("2026-10", cycle),
      ...keyed("2026-09", cycle),
      ...keyed("2026-08", { 22: 9999 }), // a fourth one back: left out
    ];
    const w = cycleWeeks(rows, OPTS)!;
    expect(w.cycles).toBe(3);
    expect(w.weeks.map((x) => x.share)).toEqual([34, 22, 22, 22]);
  });

  it("leaves out bills and regular payments, which land on fixed days", () => {
    const rows = [...keyed("2026-11", EVEN), row({ date: "2026-11-01", rm: 2000, item: "Rent" })];
    expect(cycleWeeks(rows, { ...OPTS, excludeKeys: new Set(["rent"]) })!.weeks.map((x) => x.share)).toEqual([25, 25, 25, 25]);
    expect(cycleWeeks(rows, OPTS)!.weeks[0].share).toBeGreaterThan(70);
  });

  it("never counts income or system rows", () => {
    const rows = [
      ...keyed("2026-11", EVEN),
      row({ date: "2026-11-02", rm: 5000, type: "income", cat: "Salary" }),
      row({ date: "2026-11-03", rm: 700, item: "Cash gap", isSystem: true }),
    ];
    expect(cycleWeeks(rows, OPTS)!.weeks.map((x) => x.share)).toEqual([25, 25, 25, 25]);
  });

  it("skips a cycle the data does not cover from its first day", () => {
    const rows = [...keyed("2026-11", EVEN), ...keyed("2026-10", { 20: 300, 25: 300 })];
    // The data starts on 14 Oct: October's first weeks are missing, so only November counts.
    const w = cycleWeeks(rows, { ...OPTS, dataStart: "2026-10-14" })!;
    expect(w.cycles).toBe(1);
    expect(w.weeks.map((x) => x.share)).toEqual([25, 25, 25, 25]);
  });

  it("finds a cycle's real first day with startOf (pay cycles start mid-month)", () => {
    const rows = keyed("2026-11", EVEN);
    const startOf = (key: string) => (key === "2026-11" ? "2026-10-26" : `${key}-01`);
    expect(cycleWeeks(rows, { ...OPTS, dataStart: "2026-10-27", startOf })).toBeNull();
    expect(cycleWeeks(rows, { ...OPTS, dataStart: "2026-10-26", startOf })).not.toBeNull();
  });

  it("shows nothing with no complete cycle, no data start, or too little money or too few entries", () => {
    expect(cycleWeeks(keyed("2026-12", EVEN), OPTS)).toBeNull();
    expect(cycleWeeks([], OPTS)).toBeNull();
    expect(cycleWeeks(keyed("2026-11", { 1: 100, 8: 100, 15: 100, 22: 100 }), { ...OPTS, dataStart: null })).toBeNull();
    // Under RM 200 in all.
    expect(MIN_WEEK_SPEND).toBe(20_000);
    expect(cycleWeeks(keyed("2026-11", { 1: 20, 2: 20, 8: 20, 9: 20, 15: 20, 16: 20, 22: 20, 23: 20 }), OPTS)).toBeNull();
    // Enough money in too few entries.
    expect(MIN_WEEK_ENTRIES).toBe(8);
    expect(cycleWeeks(keyed("2026-11", { 1: 500, 8: 500, 15: 500, 22: 500 }), OPTS)).toBeNull();
  });

  it("counts calendar months from the 1st the same way", () => {
    const rows = keyed("2026-11", { 1: 50, 2: 50, 3: 50, 9: 50, 16: 50, 17: 50, 23: 50, 24: 50 });
    const w = cycleWeeks(rows, OPTS)!;
    expect(w.weeks.map((x) => x.share)).toEqual([38, 12, 25, 25]);
  });
});
