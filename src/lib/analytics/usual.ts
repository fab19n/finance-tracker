import { formatRM, formatRMWhole } from "@/lib/money";
import { mean } from "./stats";
import type { FlowRow } from "./summary";

/**
 * "Against your usual": what each category has cost so far this period, against what it usually cost by the same day in
 * the periods before. Pure (rows in, numbers out; no database, no clock).
 *
 * This is the ONE piece of maths behind both the "category creep" finding (`detectLeaks`, leakage.ts) and the Insights
 * chart, so the finding and the chart cannot disagree. The rules, which leakage.ts used to hold inline:
 *   - like-for-like: days 1..`day` of this period against days 1..`day` of each earlier one (a straight-line projection
 *     would call a rent paid on the 1st "244% above usual");
 *   - the baseline is the three periods before this one, and one counts only if the data covers it FROM DAY 1 (data that
 *     starts on the 26th would make that month look nearly empty and every category look like creep);
 *   - nothing is judged before day 5, nor with fewer than two baseline periods.
 * Rows are the period's rows, re-keyed to periods (`rekeyRows`), income and expenses together as `detectLeaks` gets them.
 */

/** Too early in the period to compare before this day. */
export const USUAL_MIN_DAY = 5;
/** The periods before this one that make up "usual". */
export const USUAL_BASELINE_PERIODS = 3;
/** ...and at least this many of them must carry data, or there is no usual to speak of. */
export const USUAL_MIN_BASELINES = 2;
/** By-now history must be at least this share of a usual period to be comparable (bills paid late in the period are not). */
export const USUAL_MIN_COMPARABLE = 0.2;
/** The chart leaves out gaps smaller than this (RM 5): a bar of that size is noise, not a finding. */
export const USUAL_MIN_SHOWN = 500;
/** The chart's rows: the biggest above usual and the biggest below usual. */
export const USUAL_SHOWN_ABOVE = 5;
export const USUAL_SHOWN_BELOW = 3;

const monthOf = (iso: string) => iso.slice(0, 7);
const dayOf = (iso: string) => Number(iso.slice(8, 10));

/** The `n` months before `month`, newest first ('2026-10' -> '2026-09', '2026-08', ...). */
export function previousMonths(month: string, n: number): string[] {
  const [y, m] = month.split("-").map(Number);
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - (i + 1), 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  });
}

/**
 * The earlier periods that count as "usual": up to three before `month` that the data covers from day 1 and that
 * hold at least one row. A month recorded only from the 26th would look like one in which little was spent.
 */
export function baselinePeriods(rows: FlowRow[], month: string): string[] {
  const dataStart = rows.reduce((first, r) => (r.date < first ? r.date : first), `${month}-31`);
  return previousMonths(month, USUAL_BASELINE_PERIODS).filter((m) => dataStart <= `${m}-01` && rows.some((r) => monthOf(r.date) === m));
}

export type CategoryUsual = {
  /** The category's id (the first entry seen), null when its entries carry none. */
  id: number | null;
  name: string;
  /** Spent in days 1..day of this period (sen). */
  soFar: number;
  /** What was spent by the same day, on average over the baseline periods (sen, may be fractional). */
  usualByNow: number;
  /** What a whole baseline period usually cost (sen, may be fractional). */
  usualFull: number;
  /** soFar - usualByNow: above usual is positive. */
  delta: number;
  /** Enough history to judge it: usual spending exists, and by now it is a real share of it (or this period already beat a whole usual one). */
  comparable: boolean;
  /** Spending now, none in any baseline period. */
  isNew: boolean;
};

export type UsualResult = {
  /** The baseline periods used, newest first. */
  baselines: string[];
  /** The day the comparison was made at. */
  day: number;
  /** Enough to judge at all: past day `USUAL_MIN_DAY` and at least `USUAL_MIN_BASELINES` baseline periods. `categories` is empty otherwise. */
  ready: boolean;
  /** Every non-system expense category seen this period or in the baseline, in the order its entries first appear. */
  categories: CategoryUsual[];
};

/** One category's comparison, from its soFar / usual figures. */
function isComparable(soFar: number, usualByNow: number, usualFull: number): boolean {
  // When history says little is normally spent by now (bills paid later in the period),
  // only speak up if this period has already beaten a whole usual one.
  return usualFull > 0 && (usualByNow >= usualFull * USUAL_MIN_COMPARABLE || soFar > usualFull);
}

export function categoryVsUsual(rows: FlowRow[], month: string, day: number): UsualResult {
  const baselines = baselinePeriods(rows, month);
  const ready = day >= USUAL_MIN_DAY && baselines.length >= USUAL_MIN_BASELINES;
  if (!ready) return { baselines, day, ready, categories: [] };

  type Acc = { id: number | null; name: string; full: Map<string, number>; toDate: Map<string, number> };
  const byName = new Map<string, Acc>();
  for (const r of rows) {
    if (r.type !== "expense" || r.isSystem) continue;
    const c: Acc = byName.get(r.categoryName) ?? { id: r.categoryId, name: r.categoryName, full: new Map(), toDate: new Map() };
    const m = monthOf(r.date);
    c.full.set(m, (c.full.get(m) ?? 0) + r.amount);
    if (dayOf(r.date) <= day) c.toDate.set(m, (c.toDate.get(m) ?? 0) + r.amount);
    byName.set(r.categoryName, c);
  }

  const categories: CategoryUsual[] = [];
  for (const c of byName.values()) {
    const usualFull = mean(baselines.map((m) => c.full.get(m) ?? 0));
    const usualByNow = mean(baselines.map((m) => c.toDate.get(m) ?? 0));
    const soFar = c.toDate.get(month) ?? 0;
    // Seen this period or in the baseline: a category only older periods ever used is not part of the comparison.
    if (usualFull <= 0 && soFar <= 0) continue;
    categories.push({
      id: c.id,
      name: c.name,
      soFar,
      usualByNow,
      usualFull,
      delta: soFar - usualByNow,
      comparable: isComparable(soFar, usualByNow, usualFull),
      isNew: usualFull <= 0 && soFar > 0,
    });
  }
  return { baselines, day, ready, categories };
}

export type UsualBar = CategoryUsual & {
  side: "above" | "below";
  /** The bar's length as a percent of the HALF track (the longest gap shown is 100). */
  halfPct: number;
};

export type UsualBars = {
  /** Biggest first. */
  above: UsualBar[];
  /** Biggest first (the most under). */
  below: UsualBar[];
  /** The longest gap shown, sen: one scale for both sides, so a longer bar is more money. At least 1. */
  scale: number;
};

/**
 * What the chart draws. Shows nothing (empty `above` and `below`) when the comparison is not ready, when no category
 * can be judged, or when no gap reaches `USUAL_MIN_SHOWN`. A category with too little history to judge is left out
 * (except a new one, which is plainly above a usual of nothing).
 */
export function usualBars(result: UsualResult): UsualBars {
  const none: UsualBars = { above: [], below: [], scale: 1 };
  if (!result.ready || !result.categories.some((c) => c.comparable)) return none;

  const judged = result.categories.filter((c) => (c.comparable || c.isNew) && Math.abs(c.delta) >= USUAL_MIN_SHOWN);
  const above = judged.filter((c) => c.delta > 0).sort((a, b) => b.delta - a.delta).slice(0, USUAL_SHOWN_ABOVE);
  const below = judged.filter((c) => c.delta < 0).sort((a, b) => a.delta - b.delta).slice(0, USUAL_SHOWN_BELOW);
  const scale = Math.max(1, ...[...above, ...below].map((c) => Math.abs(c.delta)));
  const bar = (c: CategoryUsual, side: UsualBar["side"]): UsualBar => ({ ...c, side, halfPct: Math.round((Math.abs(c.delta) / scale) * 10000) / 100 });
  return { above: above.map((c) => bar(c, "above")), below: below.map((c) => bar(c, "below")), scale };
}

/** The figure at the end of a bar: "+RM 210" above usual, "−RM 85" below (a real minus sign, never colour alone). */
export function signedGap(delta: number): string {
  return `${delta < 0 ? "−" : "+"}${formatRMWhole(Math.abs(delta))}`;
}

/** What a screen reader hears for one bar: the gap in words, the two figures behind it, then (for a link) where the row goes. */
export function usualBarLabel(b: UsualBar, unit: "cycle" | "month", day: number, link = true): string {
  const tail = link ? ". See the entries" : "";
  if (b.isNew) return `${b.name}: ${formatRM(b.soFar)} so far, new this ${unit}, nothing spent in it before${tail}`;
  const gap = formatRM(Math.abs(b.delta));
  const words = b.side === "above" ? `${gap} above your usual` : `${gap} below your usual`;
  return `${b.name}: ${words} by day ${day}. ${formatRM(b.soFar)} so far, usually ${formatRM(Math.round(b.usualByNow))}${tail}`;
}
