import { shiftMonth } from "@/lib/dates";
import type { CycleFlow } from "@/lib/plan/savings-flow";
import { periodKey } from "./periods";
import { paycheckIn } from "./summary";

/**
 * "Where each pay went": one stacked bar per pay cycle. Pure (flows in, bars out; no database, no clock).
 *
 * The five pieces never overlap, so a bar's length is real money:
 *   - with money left over the pieces add up to the pay (bills + everyday + from savings + left over = pay);
 *   - with overspending they add up to what was spent (the part of the spending beyond the pay is `over`).
 *
 * `fromSavings` is the money that was drawn back from savings (the top-ups) to cover a shortfall. It is part of the
 * spending, not an extra on top of it, and it is NEVER counted as left over: the planning gap (the payday split left too
 * little for the bills) comes out of Bills, the rest (everyday spending that ran past what was left) out of Everyday, as
 * in savings-flow.ts. Whatever was spent beyond the pay is painted `over`, taken from Everyday first, then Bills, then
 * the savings piece.
 */

/** The current cycle plus five earlier ones. */
export const MAX_PAY_BARS = 6;

export type PayBarSegments = {
  /** Bills paid from the pay (billsPaid, less the part the savings top-up covered). */
  bills: number;
  /** Everything else spent (variable, less the part the savings top-up covered and any overspend). */
  everyday: number;
  /** Spending paid for with money drawn back from savings (planning gap + everyday-from-savings). */
  fromSavings: number;
  /** What is left of the pay (so far, for the cycle in progress). */
  leftOver: number;
  /** Spending beyond the pay. */
  over: number;
};

export type PayBar = {
  /** The month the cycle is named after, 'YYYY-MM' (Home names its cycles the same way). */
  key: string;
  /** "Nov". */
  label: string;
  /** First and last day, for the Activity link. */
  from: string;
  to: string;
  /** The cycle in progress: its left over is what is left SO FAR. */
  inProgress: boolean;
  /** Pay the bar is measured against: what landed, or the expected pay when none has landed yet. */
  income: number;
  /** Bills + everyday spending (transfers are neither). */
  spent: number;
  /** No pay recorded in this cycle and none expected: nothing to measure left over against. */
  noPay: boolean;
  segments: PayBarSegments;
  /** The sum of the segments: the bar's length in sen. */
  total: number;
  /** The words at the end of the bar: "24%", "4% over", "47% left", "no pay". */
  pctLabel: string;
  pctTone: "normal" | "danger";
};

export type PayBars = {
  /** Newest first. */
  bars: PayBar[];
  /** The longest bar (or pay) across the bars: 100% of the width. At least 1, so widths never divide by zero. */
  scale: number;
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthName = (key: string) => MONTHS[Number(key.slice(5, 7)) - 1] ?? key;

/** Take up to `want` from `have`; returns what was taken. */
const take = (have: number, want: number) => Math.min(have, Math.max(0, want));

export function cycleBars(flows: CycleFlow[], opts: { expectedIncome: number }): PayBars {
  if (!flows.length) return { bars: [], scale: 1 };

  // Name the cycles in a row from the newest, as Home does, so each month appears once.
  const newest = periodKey(flows[0].start, flows[0].end);

  const bars: PayBar[] = [];
  flows.slice(0, MAX_PAY_BARS).forEach((f, i) => {
    const key = shiftMonth(newest, -i);
    const spent = f.billsPaid + f.variable;
    const hasPay = paycheckIn(f.income, opts.expectedIncome);
    if (!hasPay && spent <= 0) return;

    // Pay that landed, else what you expect (a cycle in progress before payday has landed).
    const income = hasPay ? f.income : Math.max(0, opts.expectedIncome);
    const noPay = income <= 0;
    const saved = income - spent;
    const leftOver = noPay ? 0 : Math.max(0, saved);
    const over = noPay ? 0 : Math.max(0, -saved);

    // The savings top-up: the planning gap covers bills, the rest covers everyday spending.
    let bills = f.billsPaid;
    let everyday = f.variable;
    const gapPart = take(bills, f.planningGap);
    const everydayPart = take(everyday, f.everydayFromSavings);
    bills -= gapPart;
    everyday -= everydayPart;
    let fromSavings = gapPart + everydayPart;

    // Spending beyond the pay is painted over: the end of the spending, not extra length.
    let rest = over;
    const fromEveryday = take(everyday, rest);
    everyday -= fromEveryday;
    rest -= fromEveryday;
    const fromBills = take(bills, rest);
    bills -= fromBills;
    rest -= fromBills;
    fromSavings -= take(fromSavings, rest);

    const segments: PayBarSegments = { bills, everyday, fromSavings, leftOver, over };
    const total = bills + everyday + fromSavings + leftOver + over;
    const inProgress = !f.complete;

    let pctLabel: string;
    let pctTone: PayBar["pctTone"] = "normal";
    if (noPay) pctLabel = "no pay";
    else if (over > 0) {
      pctLabel = `${Math.max(1, Math.round((over / income) * 100))}% over`;
      pctTone = "danger";
    } else {
      const pct = Math.round((leftOver / income) * 100);
      pctLabel = inProgress ? `${pct}% left` : `${pct}%`;
    }

    bars.push({ key, label: monthName(key), from: f.start, to: f.end, inProgress, income, spent, noPay, segments, total, pctLabel, pctTone });
  });

  const scale = Math.max(1, ...bars.map((b) => Math.max(b.total, b.spent, b.income)));
  return { bars, scale };
}

/** A piece's width as a percentage of the scale, two decimals. */
export function segmentWidth(sen: number, scale: number): number {
  return Math.round((Math.max(0, sen) / Math.max(1, scale)) * 10000) / 100;
}
