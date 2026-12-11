/**
 * Do the budgets fit the money? Pure: numbers in, a verdict out (no database, no clock).
 *
 * A budget is set per category, by feel. On its own it says nothing about whether ALL of them together fit into what a pay
 * cycle really leaves once the bills are paid and the savings goal is put aside. Two questions, two functions:
 *
 *   budgetFit   (planning)  pay - bills due this cycle - savings goal - buffer = the ROOM the budgets must fit in.
 *                           The everyday budgets plus what usually goes on categories with no budget must fit inside it.
 *   liveLimits  (this cycle) what the budgets still allow, against what can still be spent without eating into the goal.
 *                           When that is less, every budget's remaining amount is cut by the same share.
 *
 * A bill is never counted twice: rent is a bill AND part of a Housing budget. The bills are taken off the pay once, so
 * only the part of a budget ABOVE its category's bills (the "everyday" part) has to fit in the room.
 */

export type FitBill = { categoryId: number | null; amount: number };
export type FitBudget = { categoryId: number; name: string; budget: number };

export type FitRow = {
  categoryId: number;
  name: string;
  budget: number;
  /** This cycle's bills filed under the category (their highest amounts): already taken off the pay. */
  billPart: number;
  /** budget - billPart, never below 0: what this budget asks of the room. */
  everyday: number;
  /** What you usually spend here besides bills, per cycle; null with no history to go on. */
  usual: number | null;
  /** The budget is smaller than its own bills: it will always read "over". */
  belowBills: boolean;
  /** A budget that fits (rounded down to RM 10 on the everyday part), present only when it differs from `budget`. */
  suggested: number | null;
};

export type BudgetFit = {
  /** "no-pay": no pay is known yet, so there is nothing to check against. */
  state: "no-pay" | "fits" | "tight" | "over";
  income: number;
  bills: number;
  goal: number;
  buffer: number;
  /** income - bills - goal - buffer. */
  room: number;
  /** Sum of the everyday parts of the budgets. */
  budgeted: number;
  /** What usually goes on categories that have no budget, per cycle. */
  unbudgeted: number;
  /** room - budgeted - unbudgeted: negative is how far over. */
  gap: number;
  /** Nothing is left for budgets at all (pay minus bills, goal, buffer and unbudgeted spending is 0 or less): trimming the
   *  budgets cannot close it, so no trims are suggested; the goal, the bills or the pay has to give. */
  noRoom: boolean;
  rows: FitRow[];
};

/** Within this share of the pay counts as "tight", not comfortably fitting. */
export const TIGHT_SHARE = 0.05;
/** Suggestions are whole tens of ringgit. */
const ROUND = 1000;

export function budgetFit(i: {
  income: number;
  goal: number;
  buffer: number;
  /** The bills due this cycle, at their highest amounts (what the payday plan sets aside). */
  bills: FitBill[];
  budgets: FitBudget[];
  /** Usual everyday (non-bill) spending per category per cycle. */
  usual: Map<number, number>;
}): BudgetFit {
  const bills = i.bills.reduce((s, b) => s + b.amount, 0);
  const room = i.income - bills - i.goal - i.buffer;
  const budgetIds = new Set(i.budgets.map((b) => b.categoryId));
  const rows: FitRow[] = i.budgets.map((b) => {
    const billPart = i.bills.filter((x) => x.categoryId === b.categoryId).reduce((s, x) => s + x.amount, 0);
    return {
      categoryId: b.categoryId,
      name: b.name,
      budget: b.budget,
      billPart,
      everyday: Math.max(0, b.budget - billPart),
      usual: i.usual.has(b.categoryId) ? i.usual.get(b.categoryId)! : null,
      belowBills: b.budget < billPart,
      suggested: null,
    };
  });
  let unbudgeted = 0;
  for (const [id, amount] of i.usual) if (!budgetIds.has(id)) unbudgeted += amount;
  const budgeted = rows.reduce((s, r) => s + r.everyday, 0);
  const gap = room - budgeted - unbudgeted;
  const state: BudgetFit["state"] = i.income <= 0 ? "no-pay" : gap < 0 ? "over" : gap < i.income * TIGHT_SHARE ? "tight" : "fits";
  const noRoom = state !== "no-pay" && room - unbudgeted <= 0;
  if (state === "over" && !noRoom) suggestTrims(rows, -gap);
  return { state, income: i.income, bills, goal: i.goal, buffer: i.buffer, room, budgeted, unbudgeted, gap, noRoom, rows };
}

/**
 * Find `short` sen to cut. First take each budget down towards what you usually spend there (the biggest padding first):
 * money you set aside and don't use is the easiest to give up. Only if that is not enough, cut what remains of every
 * everyday budget by the same share. Each suggestion is rounded DOWN to RM 10, so the suggestions together always fit.
 */
function suggestTrims(rows: FitRow[], short: number): void {
  const next = new Map(rows.map((r) => [r.categoryId, r.everyday]));
  let left = short;
  const padded = rows
    .filter((r) => r.usual !== null && r.everyday > r.usual)
    .sort((a, b) => b.everyday - b.usual! - (a.everyday - a.usual!));
  for (const r of padded) {
    if (left <= 0) break;
    const cut = Math.min(r.everyday - r.usual!, left);
    next.set(r.categoryId, r.everyday - cut);
    left -= cut;
  }
  if (left > 0) {
    const total = [...next.values()].reduce((s, v) => s + v, 0);
    const keep = total > 0 ? Math.max(0, (total - left) / total) : 0;
    for (const [id, v] of next) next.set(id, v * keep);
  }
  for (const r of rows) {
    const everyday = Math.floor(next.get(r.categoryId)! / ROUND) * ROUND;
    const suggested = r.billPart + everyday;
    r.suggested = everyday < r.everyday && suggested < r.budget ? suggested : null;
  }
}

/** A budget as it stands part-way through the cycle (the fields of `BudgetRow` that matter here). */
export type LiveBudget = { categoryId: number; budget: number; spent: number; billsPaid: number; billsDue: number };

export type LiveLimits = {
  state: "fits" | "short";
  /** What the budgets still allow for everyday spending, summed. */
  budgetsLeft: number;
  /** Safe to spend, less the part of the goal not moved yet, less what usually still goes on unbudgeted categories. */
  available: number;
  /** The part of this cycle's goal that has not been moved to savings yet. */
  goalOutstanding: number;
  /** What categories with no budget usually still take before payday. */
  otherExpected: number;
  /** available / budgetsLeft, 0..1; 1 when everything fits. */
  share: number;
  /** budgetsLeft - available when short, else 0. */
  shortBy: number;
  /** Per category: what the budget still allows, and what can be spent there and still keep the goal. */
  byCategory: Map<number, { left: number; onGoal: number }>;
};

/**
 * This cycle, so far. A budget's everyday allowance is the budget less its bills (paid ones at what was paid, unpaid ones
 * at their usual amount); what it still allows is that less the everyday spending so far. The money that can really still
 * go on budgets is the Plan's Safe to spend (the spending account after the bills it still pays) less the part of the goal
 * not moved to savings yet, less what the unbudgeted categories usually take in the days that are left.
 */
export function liveLimits(i: {
  budgets: LiveBudget[];
  safe: number;
  goal: number;
  /** Moved from the spending account to savings this cycle so far. */
  moved: number;
  /** Usual spending per cycle on categories with no budget. */
  unbudgetedUsual: number;
  /** Share of the cycle gone, 0..1. */
  pace: number;
}): LiveLimits {
  const goalOutstanding = Math.max(0, i.goal - i.moved);
  const otherExpected = Math.round(i.unbudgetedUsual * Math.max(0, 1 - i.pace));
  const available = i.safe - goalOutstanding - otherExpected;
  const left = new Map<number, number>();
  for (const b of i.budgets) {
    const allowance = Math.max(0, b.budget - b.billsPaid - b.billsDue);
    const everydaySpent = Math.max(0, b.spent - b.billsPaid);
    left.set(b.categoryId, Math.max(0, allowance - everydaySpent));
  }
  const budgetsLeft = [...left.values()].reduce((s, v) => s + v, 0);
  const short = budgetsLeft > available;
  const share = !short ? 1 : budgetsLeft > 0 ? Math.max(0, available) / budgetsLeft : 0;
  const byCategory = new Map<number, { left: number; onGoal: number }>();
  // Rounded down to whole ringgit, so the cut limits together never exceed what is available.
  for (const [id, l] of left) byCategory.set(id, { left: l, onGoal: short ? Math.floor((l * share) / 100) * 100 : l });
  return {
    state: short ? "short" : "fits",
    budgetsLeft,
    available,
    goalOutstanding,
    otherExpected,
    share,
    shortBy: short ? budgetsLeft - available : 0,
    byCategory,
  };
}

/**
 * Usual everyday spending per category per cycle: the mean over the given periods (each counted, empty ones included) of
 * the expenses that did not pay a bill. `periods` should be complete ones the data covers from their first day.
 */
export function usualSpend(
  periods: { start: string; end: string }[],
  txs: { id: number; date: string; amount: number; type: string; categoryId: number | null }[],
  billTxIds: Set<number>,
): Map<number, number> {
  const out = new Map<number, number>();
  if (periods.length === 0) return out;
  for (const t of txs) {
    if (t.type !== "expense" || t.categoryId == null || billTxIds.has(t.id)) continue;
    if (!periods.some((p) => t.date >= p.start && t.date <= p.end)) continue;
    out.set(t.categoryId, (out.get(t.categoryId) ?? 0) + t.amount);
  }
  for (const [id, total] of out) out.set(id, Math.round(total / periods.length));
  return out;
}
