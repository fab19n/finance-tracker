import { lastMonths, monthEnd, shiftMonth, shortMonthLabel } from "@/lib/dates";
import { balanceDelta, type LedgerEntry } from "./ledger";

/**
 * "Net worth: what you hold" over time. Pure (plain inputs in, points out; no database, no clock: the caller says what
 * "today" is).
 *
 * Net worth is what Home shows: the balance of every account that is not archived and not an investment (opening balance
 * plus every entry, via `balanceDelta`), plus the current value of every investment. There are no debts, so this is what
 * you HOLD. The LAST point is Home's figure to the sen: for the month in progress it counts every entry (even one dated
 * later than today, as `getAccountBalances` does) and each investment's current `value`, not a step from its series.
 * Earlier points are month-end balances.
 *
 * Opening balances are undated, so the curve starts at the first entry (or the first investment valuation or flow), not
 * before it.
 */

/** The curve is the last twelve months at most. */
export const MAX_MONTHS = 12;
/** One point is not a curve: fewer than this many months and nothing is drawn. */
export const MIN_POINTS = 2;
/** The delta chips compare with the month-end this many months back. */
export const CHANGE_MONTHS = [1, 3, 6] as const;
/** A change that rounds to under this many sen (half a ringgit, so the whole-ringgit figure would read RM 0) is "no change". */
export const FLAT_UNDER = 50;

/** A counted bank, cash or e-wallet account: not archived, not an investment. */
export type NetWorthAccount = { id: number; opening: number };

/** One investment: its value over time (a step series) and what it is worth now (Home's figure for it). */
export type NetWorthInvestment = { series: { date: string; value: number }[]; value: number };

export type NetWorthInput = {
  accounts: NetWorthAccount[];
  /** Every entry that can touch those accounts, in any order. */
  entries: LedgerEntry[];
  investments: NetWorthInvestment[];
  today: string;
};

export type NetWorthPoint = {
  /** 'YYYY-MM'. */
  month: string;
  /** The month's last day, or `today` for the month in progress. */
  date: string;
  /** Bank, cash and e-wallet balances, sen. */
  cash: number;
  /** Investments, as last valued, sen. */
  investments: number;
  total: number;
};

export type NetWorthSeries = {
  /** Oldest first, one per month, the last on `today`'s month. At most `MAX_MONTHS`. */
  points: NetWorthPoint[];
  /** Some counted account has an opening balance, which has no date: the curve starts at the first entry, not before it. */
  undatedOpenings: boolean;
};

/** An investment's value at the end of `date`: its last point on or before it (a step series), 0 before the first. */
function stepValue(series: { date: string; value: number }[], date: string): number {
  let out = 0;
  for (const p of series) {
    if (p.date > date) break;
    out = p.value;
  }
  return out;
}

export function netWorthSeries(input: NetWorthInput): NetWorthSeries {
  const { accounts, entries, investments, today } = input;
  const nowMonth = today.slice(0, 7);
  const counted = new Set(accounts.map((a) => a.id));
  const opening = accounts.reduce((s, a) => s + a.opening, 0);
  const undatedOpenings = accounts.some((a) => a.opening !== 0);

  // What each entry did to the counted accounts' total, by month. A transfer between two counted accounts nets to zero.
  const deltaByMonth = new Map<string, number>();
  let firstMonth: string | null = null;
  for (const e of entries) {
    const onFrom = counted.has(e.accountId);
    const onTo = e.toAccountId !== null && e.toAccountId !== e.accountId && counted.has(e.toAccountId);
    if (!onFrom && !onTo) continue;
    const delta = (onFrom ? balanceDelta(e, e.accountId) : 0) + (onTo ? balanceDelta(e, e.toAccountId!) : 0);
    const m = e.date.slice(0, 7);
    deltaByMonth.set(m, (deltaByMonth.get(m) ?? 0) + delta);
    if (firstMonth === null || m < firstMonth) firstMonth = m;
  }
  for (const inv of investments) {
    // An empty investment account still has a point for "today" (value 0): that is no history, so it starts nothing.
    if (inv.series.length === 1 && inv.series[0].date === today && inv.series[0].value === 0) continue;
    const m = inv.series[0]?.date.slice(0, 7);
    if (m && (firstMonth === null || m < firstMonth)) firstMonth = m;
  }
  if (firstMonth === null) return { points: [], undatedOpenings };

  // Nothing happened before the first month, and nothing after "now" is a month-end yet (the month in progress counts it all).
  const start = firstMonth > nowMonth ? nowMonth : firstMonth;
  const months = lastMonths(nowMonth, MAX_MONTHS).filter((m) => m >= start);
  // Entries dated before the window are in every window month's running sum, so each point adds up from the beginning.
  const sortedMonths = [...deltaByMonth.keys()].sort();
  const investNow = investments.reduce((s, i) => s + i.value, 0);

  const points: NetWorthPoint[] = months.map((month) => {
    const current = month === nowMonth;
    let cash = opening;
    for (const m of sortedMonths) {
      if (!current && m > month) break;
      cash += deltaByMonth.get(m)!;
    }
    const end = monthEnd(month);
    const held = current ? investNow : investments.reduce((s, i) => s + stepValue(i.series, end), 0);
    return { month, date: current ? today : end, cash, investments: held, total: cash + held };
  });
  return { points, undatedOpenings };
}

export type NetWorthChange = {
  months: (typeof CHANGE_MONTHS)[number];
  /** What the change is measured from, e.g. "end of Nov 26": the baseline is a month-end, not "a month ago". */
  label: string;
  /** Now minus then, sen. */
  change: number;
  /** "up" and "down" need at least `FLAT_UNDER` sen; anything smaller is "flat". */
  direction: "up" | "down" | "flat";
};

/**
 * Change since the month-end 1, 3 and 6 months before the current month: the point for that month, or the nearest earlier
 * one. A chip exists only when such a point does (a younger book has fewer chips, never an invented baseline).
 */
export function netWorthChanges(points: NetWorthPoint[]): NetWorthChange[] {
  const now = points[points.length - 1];
  if (!now) return [];
  const out: NetWorthChange[] = [];
  for (const months of CHANGE_MONTHS) {
    const target = shiftMonth(now.month, -months);
    let then: NetWorthPoint | null = null;
    for (const p of points) if (p.month <= target) then = p;
    if (!then) continue;
    const change = now.total - then.total;
    out.push({
      months,
      label: `end of ${shortMonthLabel(then.month)}`,
      change,
      direction: Math.abs(change) < FLAT_UNDER ? "flat" : change > 0 ? "up" : "down",
    });
  }
  return out;
}

/** Drawing space of the strip (viewBox units). `TOP` is left clear for the value pill. */
export const SHAPE = { width: 328, height: 100, padX: 8, top: 34, bottom: 4 } as const;

export type NetWorthShape = {
  /** The cash band: from the zero line up to the cash line. */
  cashArea: string;
  cashLine: string;
  /** The investments band: stacked on the cash line, up to the total line. */
  investArea: string;
  totalLine: string;
  /** The last point (the haloed dot). */
  end: { x: number; y: number };
  hasInvestments: boolean;
};

/**
 * Path data for the stacked strip. The vertical scale always includes zero (the bottom of the strip is RM 0 unless the
 * book went below it), so a bar of 20 against 40 really is half. Months are evenly spaced, as the points are consecutive
 * months. Null with fewer than `MIN_POINTS` points. If cash dips below zero the two bands overlap there: each line is
 * still the real figure.
 */
export function netWorthShape(points: NetWorthPoint[]): NetWorthShape | null {
  if (points.length < MIN_POINTS) return null;
  const { width, height, padX, top, bottom } = SHAPE;
  const base = height - bottom;
  let hi = 0;
  let lo = 0;
  for (const p of points) {
    hi = Math.max(hi, p.cash, p.total);
    lo = Math.min(lo, p.cash, p.total);
  }
  if (hi === lo) hi = lo + 1;
  const x = (i: number) => padX + (i * (width - 2 * padX)) / (points.length - 1);
  const y = (v: number) => base - ((v - lo) / (hi - lo)) * (base - top);
  const f = (n: number) => n.toFixed(1);
  const trace = (pick: (p: NetWorthPoint) => number) => points.map((p, i) => `${f(x(i))} ${f(y(pick(p)))}`);
  const cash = trace((p) => p.cash);
  const total = trace((p) => p.total);
  const zeroY = f(y(0));
  const last = points.length - 1;
  return {
    cashLine: `M${cash.join(" L")}`,
    totalLine: `M${total.join(" L")}`,
    cashArea: `M${cash.join(" L")} L${f(x(last))} ${zeroY} L${f(x(0))} ${zeroY} Z`,
    investArea: `M${total.join(" L")} L${[...cash].reverse().join(" L")} Z`,
    end: { x: Number(f(x(last))), y: Number(f(y(points[last].total))) },
    hasInvestments: points.some((p) => p.investments !== 0),
  };
}
