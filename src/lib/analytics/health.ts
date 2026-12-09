/**
 * Insights "Health check": four ring tiles (Left over, Fixed, Budgets, Runway). Pure: rows and figures in, plain tile data
 * out. No database, no clock; the page passes everything in.
 *
 * Every threshold below is a GUIDE to read the ring against, not advice and not a rule. Money is integer sen.
 * Transfers are neither income nor spending (the rows are `listFlowRows`, which already leave them out).
 */
import type { DuoName } from "@/components/DuoIcon";
import { formatRMWhole } from "@/lib/money";
import { monthTotals, paycheckIn, type BudgetRow, type FlowRow } from "./summary";

// ---- Guides (whole percent, judged on the number you read, so "20%" never says Watch) ------------------------------------
/** Left over: this share of pay or more is On track. */
export const LEFT_OVER_ON_TRACK_PCT = 20;
/** Left over: this share up to the guide above is Watch; under it is Low. */
export const LEFT_OVER_WATCH_PCT = 10;
/** Fixed costs (bills + regular payments): under this share of pay is On track. */
export const FIXED_ON_TRACK_UNDER_PCT = 50;
/** Fixed costs: up to and including this share is Watch; above it is Low. */
export const FIXED_WATCH_UP_TO_PCT = 65;
/** Budgets: more than this share of the budgets off track is Low (any fewer, but not none, is Watch). */
export const BUDGETS_LOW_OVER_SHARE = 0.5;
/** Runway: the ring is full at this many times the goal, so the goal tick sits at half way. */
export const RUNWAY_RING_GOALS = 2;
/** Runway: under this many months of spending is Low (from it up to the goal is Watch). */
export const RUNWAY_LOW_UNDER_MONTHS = 1;

export const FIXED_HREF = "/plan/bills";
export const RUNWAY_HREF = "/invest";
export const SET_PAY_HREF = "/settings?tab=payday";

export type HealthKey = "left-over" | "fixed" | "budgets" | "runway";
export type HealthTone = "good" | "warn" | "danger" | "muted";

export type HealthTile = {
  key: HealthKey;
  name: string;
  icon: DuoName;
  /** The figure printed inside the ring ("24%", "5/7", "2.4 mo", "-"). */
  fig: string;
  /** How much of the ring is filled, 0..1. */
  pct: number;
  /** Where the target tick sits on the ring, 0..1 (a fraction of the way round), or null for none. */
  tick: number | null;
  tone: HealthTone;
  /** One word: On track, Watch, Low, or a neutral one (So far, No pay yet, Set your pay). */
  state: string;
  hint: string;
  /** The sentence a screen reader gets for the ring. */
  aria: string;
  href: string | null;
};

export type HealthInput = {
  /** The period's rows, re-keyed to `month` the way Home does it (`periodRows`). */
  rows: FlowRow[];
  month: string;
  /** The period is still running: its money is not all spent yet, so Left over gets no verdict. */
  inProgress: boolean;
  /** Settings' expected pay, sen (0 when not set). */
  expectedIncome: number;
  fixed: {
    /** Every active bill per month, sen (`plan.commitments.monthly`: midpoints, a yearly bill a twelfth). */
    billsMonthly: number;
    /** Regular payments the app spotted (`detectRecurring(...).filter(active)`), each already per month. */
    regular: { item: string; monthlyCost: number }[];
    /** True when a regular payment is already one of the bills (it must not count twice). */
    isBill: (item: string) => boolean;
  };
  /** `budgetProgress(...)` as Home calls it. Empty = no category has a budget, and the tile is left out. */
  budgets: BudgetRow[];
  /** The Invest page's emergency-fund figure; null leaves the tile out. `known` is false until a month of spending exists. */
  runway: { monthsCovered: number; goalMonths: number; known: boolean } | null;
  /** Where each tile leads (the entries or page behind the figure). Fixed and Runway have defaults. */
  hrefs?: Partial<Record<HealthKey, string | null>>;
};

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const wholePct = (ratio: number) => Math.round(ratio * 100);
const signedPct = (n: number) => `${n < 0 ? "−" : ""}${Math.abs(n)}%`;
const toneOf = (good: boolean, warn: boolean): "good" | "warn" | "danger" => (good ? "good" : warn ? "warn" : "danger");
const STATE_WORD: Record<"good" | "warn" | "danger", string> = { good: "On track", warn: "Watch", danger: "Low" };

function leftOver(input: HealthInput, href: string | null): HealthTile {
  const t = monthTotals(input.rows, input.month);
  const base = { key: "left-over", name: "Left over", icon: "trend-up", href } as const;
  if (!paycheckIn(t.income, input.expectedIncome) || t.savingsRate === null) {
    return {
      ...base,
      fig: "–",
      pct: 0,
      tick: null,
      tone: "muted",
      state: input.inProgress ? "No pay yet" : "No pay",
      hint: "No pay recorded in this period",
      aria: `Left over: no pay recorded in this period.`,
    };
  }
  const n = wholePct(t.savingsRate);
  const fig = signedPct(n);
  const tick = LEFT_OVER_ON_TRACK_PCT / 100;
  const guide = `guide ${LEFT_OVER_ON_TRACK_PCT} percent or more`;
  if (input.inProgress) {
    return {
      ...base,
      fig,
      pct: clamp01(t.savingsRate),
      tick,
      tone: "muted",
      state: "So far",
      hint: n < 0 ? "spent more than came in so far" : `of pay left so far · guide ${LEFT_OVER_ON_TRACK_PCT}%+`,
      aria: `Left over so far: ${n} percent of pay, ${guide}. The period is not over, so no verdict yet.`,
    };
  }
  const tone = toneOf(n >= LEFT_OVER_ON_TRACK_PCT, n >= LEFT_OVER_WATCH_PCT);
  return {
    ...base,
    fig,
    pct: clamp01(t.savingsRate),
    tick,
    tone,
    state: STATE_WORD[tone],
    hint: n < 0 ? "spent more than came in" : `of pay left over · guide ${LEFT_OVER_ON_TRACK_PCT}%+`,
    aria: `Left over: ${n} percent of pay, ${guide}. ${STATE_WORD[tone]}.`,
  };
}

function fixed(input: HealthInput, href: string | null): HealthTile {
  const t = monthTotals(input.rows, input.month);
  const base = { key: "fixed", name: "Fixed", icon: "repeat" } as const;
  const landed = paycheckIn(t.income, input.expectedIncome);
  const pay = landed ? t.income : input.expectedIncome > 0 ? input.expectedIncome : 0;
  if (pay <= 0) {
    return {
      ...base,
      fig: "–",
      pct: 0,
      tick: null,
      tone: "muted",
      state: "Set your pay",
      hint: "to compare bills with pay",
      aria: "Fixed costs: set your pay to compare it with your bills and regular payments.",
      href: SET_PAY_HREF,
    };
  }
  // A regular payment already registered as a bill is in `billsMonthly`; counting it again would double it.
  const regular = input.fixed.regular.filter((r) => !input.fixed.isBill(r.item)).reduce((s, r) => s + r.monthlyCost, 0);
  const total = input.fixed.billsMonthly + regular;
  const tick = FIXED_ON_TRACK_UNDER_PCT / 100;
  if (total <= 0) {
    return {
      ...base,
      fig: "0%",
      pct: 0,
      tick,
      tone: "muted",
      state: "No bills yet",
      hint: "add your bills to see this",
      aria: "Fixed costs: no bills or regular payments set up yet.",
      href,
    };
  }
  const n = wholePct(total / pay);
  const tone = toneOf(n < FIXED_ON_TRACK_UNDER_PCT, n <= FIXED_WATCH_UP_TO_PCT);
  const word = STATE_WORD[tone];
  const of = landed ? "of pay" : "of expected pay";
  return {
    ...base,
    fig: `${n}%`,
    pct: clamp01(total / pay),
    tick,
    tone,
    state: word,
    hint: `${formatRMWhole(total)} a month · guide under ${FIXED_ON_TRACK_UNDER_PCT}%`,
    aria: `Fixed costs: ${n} percent ${of}, ${formatRMWhole(total)} a month, guide under ${FIXED_ON_TRACK_UNDER_PCT} percent. ${word}.`,
    href,
  };
}

function budgets(input: HealthInput, href: string | null): HealthTile | null {
  const total = input.budgets.length;
  if (total === 0) return null;
  const ok = input.budgets.filter((b) => b.status === "ok").length;
  const off = total - ok;
  const over = input.budgets.filter((b) => b.status === "over").length;
  const heading = off - over;
  const tone = toneOf(off === 0, off / total <= BUDGETS_LOW_OVER_SHARE);
  const word = STATE_WORD[tone];
  const parts = [over > 0 ? `${over} over budget` : "", heading > 0 ? `${heading} heading over` : ""].filter(Boolean);
  return {
    key: "budgets",
    name: "Budgets",
    icon: "plan",
    fig: `${ok}/${total}`,
    pct: ok / total,
    tick: null,
    tone,
    state: word,
    hint: off === 0 ? "all within budget" : parts.join(", "),
    aria: `Budgets: ${ok} of ${total} on track. ${word}.`,
    href,
  };
}

function runway(input: HealthInput, href: string | null): HealthTile | null {
  const r = input.runway;
  if (!r || !r.known || !(r.goalMonths > 0)) return null;
  const months = Math.max(0, r.monthsCovered);
  const read = Math.round(months * 10) / 10; // what the figure says: judge that, not the unrounded value
  const tone = toneOf(read >= r.goalMonths, read >= RUNWAY_LOW_UNDER_MONTHS);
  const word = STATE_WORD[tone];
  const fig = months >= 10 ? String(Math.round(months)) : months.toFixed(1);
  return {
    key: "runway",
    name: "Runway",
    icon: "shield",
    fig: `${fig} mo`,
    pct: clamp01(months / (RUNWAY_RING_GOALS * r.goalMonths)),
    tick: 1 / RUNWAY_RING_GOALS,
    tone,
    state: word,
    hint: `of spending covered · goal ${r.goalMonths} mo`,
    aria: `Runway: your money covers ${fig} months of spending, goal ${r.goalMonths} months. ${word}.`,
    href,
  };
}

/** The tiles to show, in order: Left over, Fixed, Budgets, Runway. A tile with nothing true to say is left out, never invented. */
export function scorecard(input: HealthInput): HealthTile[] {
  const h = input.hrefs ?? {};
  const pick = (key: HealthKey, fallback: string | null) => (key in h ? (h[key] ?? null) : fallback);
  return [
    leftOver(input, pick("left-over", null)),
    fixed(input, pick("fixed", FIXED_HREF)),
    budgets(input, pick("budgets", null)),
    runway(input, pick("runway", RUNWAY_HREF)),
  ].filter((t): t is HealthTile => t !== null);
}
