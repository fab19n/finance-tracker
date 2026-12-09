import type { Recurring } from "./recurring";

/** A price that rose this much (0.10 = 10%) since the first charge is flagged. */
export const PRICE_RISE = 0.1;
/** Rows shown before "N more", and the segments of the stacked bar before the folded one. */
export const PAYMENTS_SHOWN = 5;

export type PaymentRow = {
  item: string;
  /** normalised to a month, sen */
  monthly: number;
  /** bar length against the largest payment, 0-100 */
  barPct: number;
  cadence: Recurring["cadence"];
  /** typical charge, sen */
  amount: number;
  annualCost: number;
  category: string;
  /** the price went up PRICE_RISE or more since the first charge */
  rise: boolean;
  /** the rise as a whole percent (12 = 12%); 0 when there is none */
  risePct: number;
  /** matches a registered bill (decided by the caller) */
  isBill: boolean;
};

export type PaymentSegment = {
  /** the payment's name, or "N more" for the folded one */
  item: string;
  monthly: number;
  /** share of the monthly total, 0-100, not rounded (so the segments add up to 100) */
  pct: number;
  folded: boolean;
};

export type PaymentsShare = {
  totalMonthly: number;
  /** whole percent of `pay` already committed; null without a pay figure */
  sharePct: number | null;
  /** the largest payments (up to `shown`) plus one folded "N more" segment */
  segments: PaymentSegment[];
  /** every active payment, largest first */
  rows: PaymentRow[];
  /** the payments beyond `shown`: how many and what they cost a month */
  rest: { count: number; monthly: number };
};

/**
 * Regular payments against pay: what the repeating charges cost a month, what share of the pay that is, and the
 * ranked list. Only ACTIVE payments are counted (a stopped subscription is no longer spoken for). `pay` is the
 * caller's denominator (period income once pay landed, else the expected pay); null or 0 means no percentage.
 */
export function paymentsShare(
  recurring: Recurring[],
  pay: number | null,
  opts: { isBill?: (item: string) => boolean; shown?: number } = {},
): PaymentsShare {
  const shown = Math.max(1, opts.shown ?? PAYMENTS_SHOWN);
  const active = recurring.filter((r) => r.active).sort((a, b) => b.monthlyCost - a.monthlyCost);
  const totalMonthly = active.reduce((s, r) => s + r.monthlyCost, 0);
  const largest = active[0]?.monthlyCost ?? 0;

  const rows: PaymentRow[] = active.map((r) => {
    const rise = r.priceChange >= PRICE_RISE - 1e-9;
    return {
      item: r.item,
      monthly: r.monthlyCost,
      barPct: largest > 0 ? Math.round((r.monthlyCost / largest) * 100) : 0,
      cadence: r.cadence,
      amount: r.amount,
      annualCost: r.annualCost,
      category: r.category,
      rise,
      risePct: rise ? Math.round(r.priceChange * 100) : 0,
      isBill: opts.isBill ? opts.isBill(r.item) : false,
    };
  });

  const pct = (sen: number) => (totalMonthly > 0 ? (sen / totalMonthly) * 100 : 0);
  const segments: PaymentSegment[] = rows
    .slice(0, shown)
    .map((r) => ({ item: r.item, monthly: r.monthly, pct: pct(r.monthly), folded: false }));
  const restRows = rows.slice(shown);
  const restMonthly = restRows.reduce((s, r) => s + r.monthly, 0);
  if (restRows.length > 0) {
    segments.push({ item: `${restRows.length} more`, monthly: restMonthly, pct: pct(restMonthly), folded: true });
  }

  return {
    totalMonthly,
    sharePct: pay !== null && pay > 0 ? Math.round((totalMonthly / pay) * 100) : null,
    segments,
    rows,
    rest: { count: restRows.length, monthly: restMonthly },
  };
}
