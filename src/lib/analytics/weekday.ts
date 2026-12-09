import { detectRecurring } from "./recurring";
import type { FlowRow } from "./summary";

/**
 * "When it leaks": the average everyday spend on each weekday, and how a pay cycle's spending splits by cycle week.
 * Pure (rows in, numbers out; no database, no clock: `today` comes in).
 *
 * The weekday profile reads the data the SAME way as the "Weekends cost you Nx a weekday" finding in leakage.ts
 * (sections 6 and 7, `since60` / `wkendN` / `wkdayN`), so the chart and that finding can never disagree:
 *   - the window is the last 60 real days, but it starts on the first everyday expense inside it (a month of data is
 *     not diluted by empty days before the app was used), and runs to today;
 *   - only expenses count; system rows (unaccounted cash) and transfers never do;
 *   - bills and regular payments are planned spending, never everyday: left out by item name (`weekdayExcludeKeys`);
 *   - the same gates: at least 28 days between the first entry and today, 6 weekend days and 12 weekdays.
 * Each average divides by the NUMBER of that weekday inside the window (days with no spending count as RM 0).
 */

/** leakage.ts `since60`: the window is today and the 59 days before it. */
export const WEEKDAY_WINDOW_DAYS = 60;
/** leakage.ts: `daysBetween(firstDate, today) >= 28` before the spike and weekend rules say anything. */
export const MIN_SPAN_DAYS = 28;
/** leakage.ts: `wkendN >= 6 && wkdayN >= 12`. */
export const MIN_WEEKEND_DAYS = 6;
export const MIN_WEEKDAYS = 12;
/** The peak is called out only when it is this many times the mean of the other six days... */
export const PEAK_RATIO = 1.5;
/** ...and is at least RM 10 a day, so two ringgit against one is not "2x". */
export const PEAK_MIN_AVG = 1_000;

/** Monday first. */
export const WEEKDAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
/** Index of Saturday and Sunday in `WEEKDAY_NAMES`. */
const WEEKEND_FROM = 5;

const MS_DAY = 86_400_000;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / MS_DAY);
const shiftDay = (iso: string, d: number) => new Date(Date.parse(iso) + d * MS_DAY).toISOString().slice(0, 10);
/** 0 = Monday ... 6 = Sunday, from a real date. */
const weekdayIndex = (iso: string) => (new Date(Date.parse(iso)).getUTCDay() + 6) % 7;

/**
 * The names that are planned spending, lower-cased: every regular charge the detector finds plus your bills by name.
 * This is exactly the set leakage.ts builds as `recurringKeys` (line 178), from the same real-dated rows.
 */
export function weekdayExcludeKeys(rows: FlowRow[], today: string, billItems: string[] = []): Set<string> {
  return new Set([...detectRecurring(rows, today).map((r) => r.item.toLowerCase()), ...billItems.map((b) => b.trim().toLowerCase())]);
}

/** Everyday spending: an expense (never a transfer or a system row) that is not a bill or a regular payment (leakage.ts `discretionary`). */
export function isEverydaySpend(r: FlowRow, excludeKeys: ReadonlySet<string>): boolean {
  return r.type === "expense" && !r.isSystem && !(r.item && excludeKeys.has(r.item.trim().toLowerCase()));
}

/** The earliest date in the rows, or null with none (the rows need not be sorted). */
export function earliestDate(rows: { date: string }[]): string | null {
  let first: string | null = null;
  for (const r of rows) if (first === null || r.date < first) first = r.date;
  return first;
}

export type WeekdayProfile = {
  /** Average everyday spend per day, sen, Monday first. */
  avg: number[];
  /** How many of each weekday fall inside the window (the divisor of each average). */
  counts: number[];
  /** First day of the window (the first everyday expense in the last 60 days) and its length in days, today included. */
  from: string;
  windowDays: number;
  /** The tallest bar: index into `avg` (Monday = 0) and its figure. The earliest weekday wins a tie. */
  peak: { index: number; avg: number };
  /** The peak against the mean of the other six days; null when those average RM 0. */
  ratio: number | null;
  /** The peak is clearly above the rest (`PEAK_RATIO`, `PEAK_MIN_AVG`): the only time the page names it. */
  peakClear: boolean;
  /** Saturday and Sunday are drawn hatched. */
  weekendHatched: boolean;
  /** Pooled per day, the finding's own arithmetic: `ratio` is what "Weekends cost you Nx a weekday" says. */
  weekend: { avg: number; weekdayAvg: number; ratio: number };
  /** The largest average, at least 1: the bars' scale (they start at zero). */
  scale: number;
};

/**
 * The seven averages, or null when the data is too thin to say anything (shows nothing rather than a misleading chart).
 * `rows` are the REAL-dated rows (income may be mixed in; it is ignored).
 */
export function weekdayProfile(
  rows: FlowRow[],
  opts: { today: string; windowDays?: number; excludeKeys: ReadonlySet<string> },
): WeekdayProfile | null {
  const { today, excludeKeys } = opts;
  const windowDays = Math.max(1, opts.windowDays ?? WEEKDAY_WINDOW_DAYS);
  const since = shiftDay(today, -(windowDays - 1));
  const everyday = rows.filter((r) => r.date >= since && r.date <= today && isEverydaySpend(r, excludeKeys));
  const from = earliestDate(everyday);
  if (!from || daysBetween(from, today) < MIN_SPAN_DAYS) return null;

  const perDay = new Map<string, number>();
  for (const r of everyday) perDay.set(r.date, (perDay.get(r.date) ?? 0) + r.amount);

  const sums = new Array<number>(7).fill(0);
  const counts = new Array<number>(7).fill(0);
  const span = daysBetween(from, today) + 1;
  for (let i = 0; i < span; i++) {
    const date = shiftDay(from, i);
    const w = weekdayIndex(date);
    sums[w] += perDay.get(date) ?? 0;
    counts[w]++;
  }

  const weekendDays = counts[5] + counts[6];
  const weekdays = counts.slice(0, 5).reduce((s, n) => s + n, 0);
  const weekendSum = sums[5] + sums[6];
  const weekdaySum = sums.slice(0, 5).reduce((s, n) => s + n, 0);
  if (weekendDays < MIN_WEEKEND_DAYS || weekdays < MIN_WEEKDAYS || weekdaySum <= 0) return null;

  const avg = sums.map((s, i) => (counts[i] > 0 ? Math.round(s / counts[i]) : 0));
  let peakIndex = 0;
  avg.forEach((v, i) => {
    if (v > avg[peakIndex]) peakIndex = i;
  });
  const others = avg.filter((_, i) => i !== peakIndex);
  const othersMean = others.reduce((s, v) => s + v, 0) / others.length;
  const ratio = othersMean > 0 ? avg[peakIndex] / othersMean : null;
  const weekdayAvg = weekdaySum / weekdays;
  // Without its single biggest day the peak weekday must still stand out: one big purchase is not a habit.
  let peakBiggestDay = 0;
  for (const [date, sum] of perDay) if (weekdayIndex(date) === peakIndex && sum > peakBiggestDay) peakBiggestDay = sum;
  const peakWithoutBiggest = counts[peakIndex] > 1 ? (sums[peakIndex] - peakBiggestDay) / (counts[peakIndex] - 1) : 0;
  const repeats = othersMean > 0 && peakWithoutBiggest / othersMean >= PEAK_RATIO;

  return {
    avg,
    counts,
    from,
    windowDays: span,
    peak: { index: peakIndex, avg: avg[peakIndex] },
    ratio,
    peakClear: ratio !== null && ratio >= PEAK_RATIO && avg[peakIndex] >= PEAK_MIN_AVG && repeats,
    weekendHatched: true,
    weekend: { avg: Math.round(weekendSum / weekendDays), weekdayAvg: Math.round(weekdayAvg), ratio: weekendSum / weekendDays / weekdayAvg },
    scale: Math.max(1, ...avg),
  };
}

/** Whether index `i` of `WEEKDAY_NAMES` is Saturday or Sunday. */
export const isWeekendIndex = (i: number) => i >= WEEKEND_FROM;

// --- the cycle's weeks ----------------------------------------------------------

/** Days 1-7, 8-14, 15-21 and 22 to the end of the cycle, counted from payday (or from the 1st in calendar view). */
export const WEEK_BUCKETS = 4;
const WEEK_LENGTH = 7;
/** The cycles averaged: the latest complete ones, up to this many. */
export const MAX_WEEK_CYCLES = 3;
/** Fewer complete cycles than this and the strip is not shown. */
export const MIN_WEEK_CYCLES = 1;
/** Nor with less than RM 200 or 8 entries in all of them: a share of almost nothing says nothing. */
export const MIN_WEEK_SPEND = 20_000;
export const MIN_WEEK_ENTRIES = 8;

export type WeekShare = {
  /** "W1" to "W4". */
  label: string;
  /** "1-7", "8-14", "15-21", "22-end". */
  range: string;
  /** Whole percent of the spending; the four add up to exactly 100. */
  share: number;
};

export type CycleWeeks = {
  weeks: WeekShare[];
  /** How many complete cycles were averaged (1 to `MAX_WEEK_CYCLES`). */
  cycles: number;
};

const WEEK_RANGES = ["1-7", "8-14", "15-21", "22-end"];

/** Whole percents that add up to exactly 100 (largest remainder; the earlier bucket takes a tie). */
function percentsOf(parts: number[]): number[] {
  const total = parts.reduce((s, v) => s + v, 0);
  const exact = parts.map((v) => (v / total) * 100);
  const out = exact.map(Math.floor);
  let left = 100 - out.reduce((s, v) => s + v, 0);
  const order = exact.map((e, i) => ({ i, frac: e - Math.floor(e) })).sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (const { i } of order) {
    if (left <= 0) break;
    out[i]++;
    left--;
  }
  return out;
}

/**
 * How the everyday spending of the last complete pay cycles splits by cycle week, as shares of the total. `rows` are the
 * page's RE-KEYED rows (`rekeyRows`: the day of the month already means the day since payday); in calendar view they are
 * the plain rows. Bills and regular payments are left out here too: they land on fixed days and would hide the habit.
 *
 * A cycle counts when it is complete (named before `nowMonth`) AND the data covers it from its first day (`startOf(key)`
 * is not before `dataStart`, the earliest entry): a half-recorded cycle would make its first week look empty. The latest
 * `MAX_WEEK_CYCLES` such cycles with any spending are pooled. Null (nothing shown) with too little to judge.
 */
export function cycleWeeks(
  rows: FlowRow[],
  opts: {
    /** 'YYYY-MM' of the period in progress; periods named before it are complete. */
    nowMonth: string;
    excludeKeys: ReadonlySet<string>;
    /** Earliest real date in the data, or null with none. */
    dataStart: string | null;
    /** First real day of the period named `key`. Default: the 1st of that month (calendar view). */
    startOf?: (key: string) => string;
    maxCycles?: number;
  },
): CycleWeeks | null {
  const startOf = opts.startOf ?? ((key: string) => `${key}-01`);
  const maxCycles = Math.max(MIN_WEEK_CYCLES, opts.maxCycles ?? MAX_WEEK_CYCLES);
  if (!opts.dataStart) return null;

  const byCycle = new Map<string, { buckets: number[]; entries: number }>();
  for (const r of rows) {
    const key = r.date.slice(0, 7);
    if (key >= opts.nowMonth || !isEverydaySpend(r, opts.excludeKeys)) continue;
    const day = Number(r.date.slice(8, 10));
    const bucket = Math.min(WEEK_BUCKETS - 1, Math.floor((day - 1) / WEEK_LENGTH));
    const c = byCycle.get(key) ?? { buckets: new Array<number>(WEEK_BUCKETS).fill(0), entries: 0 };
    c.buckets[bucket] += r.amount;
    c.entries++;
    byCycle.set(key, c);
  }

  const chosen = [...byCycle.entries()]
    .filter(([key, c]) => startOf(key) >= opts.dataStart! && c.buckets.some((v) => v > 0))
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .slice(0, maxCycles);
  if (chosen.length < MIN_WEEK_CYCLES) return null;

  const pooled = new Array<number>(WEEK_BUCKETS).fill(0);
  let entries = 0;
  for (const [, c] of chosen) {
    c.buckets.forEach((v, i) => (pooled[i] += v));
    entries += c.entries;
  }
  const total = pooled.reduce((s, v) => s + v, 0);
  if (total < MIN_WEEK_SPEND || entries < MIN_WEEK_ENTRIES) return null;

  const shares = percentsOf(pooled);
  return {
    cycles: chosen.length,
    weeks: shares.map((share, i) => ({ label: `W${i + 1}`, range: WEEK_RANGES[i], share })),
  };
}
