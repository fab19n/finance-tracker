import { and, asc, gte, lte, min } from "drizzle-orm";
import { getDb } from "@/db/client";
import { transactions } from "@/db/schema";
import { monthEnd, monthStart, shiftMonth } from "@/lib/dates";
import { budgetFit, liveLimits, usualSpend, type BudgetFit, type LiveBudget, type LiveLimits } from "@/lib/plan/budget-fit";
import { evaluateBills } from "@/lib/plan/bills";
import { listCategories } from "./reference";
import { listBills, type PlanData } from "./plan";

export type BudgetCheck = {
  fit: BudgetFit;
  /** This cycle's limits against the goal; null outside a recorded pay cycle or without a spending account. */
  live: LiveLimits | null;
  /** How many past periods "usual" is the average of (0 = no history yet). */
  usualOver: number;
  usualUnit: "cycle" | "month";
  hasBudgets: boolean;
};

/** Past periods to average for "usual" spending. */
const USUAL_PERIODS = 3;

/**
 * The budgets against the money, for the whole book: the planning check (do they fit pay - bills - goal - buffer) and,
 * during a pay cycle, what each one can still take without eating into the goal. Takes the Plan's own data so the pay,
 * the bills due and Safe to spend are the same figures the Plan shows.
 */
export async function getBudgetCheck(plan: PlanData): Promise<BudgetCheck> {
  const db = await getDb();
  const [categories, allBills] = await Promise.all([listCategories(), listBills()]);
  const today = plan.today;

  // "Usual" comes from complete periods the data covers from their first day (a period the data starts half-way into would
  // look nearly empty). Pay cycles when salaries are recorded, else calendar months.
  const firstDate = db.select({ d: min(transactions.date) }).from(transactions).get()?.d ?? null;
  const cycles = plan.flows.filter((f) => f.complete).map((f) => ({ start: f.start, end: f.end }));
  const thisMonth = today.slice(0, 7);
  const months = [1, 2, 3].map((n) => shiftMonth(thisMonth, -n)).map((m) => ({ start: monthStart(m), end: monthEnd(m) }));
  const usualUnit = cycles.length > 0 ? "cycle" : "month";
  const periods = (cycles.length > 0 ? cycles : months).filter((p) => firstDate !== null && firstDate <= p.start).slice(0, USUAL_PERIODS);

  const from = [...periods.map((p) => p.start), plan.cycle.start].sort()[0];
  const to = today > plan.cycle.end ? today : plan.cycle.end;
  const txs = db
    .select({
      id: transactions.id,
      date: transactions.date,
      amount: transactions.amount,
      type: transactions.type,
      categoryId: transactions.categoryId,
      accountId: transactions.accountId,
      item: transactions.item,
      billId: transactions.billId,
    })
    .from(transactions)
    .where(and(gte(transactions.date, from), lte(transactions.date, to)))
    .orderBy(asc(transactions.date), asc(transactions.id))
    .all();

  // A bill payment is never "everyday" spending: one linked to a bill, or the one the Plan's checklist finds for it.
  const billTxIds = new Set(txs.filter((t) => t.billId != null).map((t) => t.id));
  for (const p of periods) for (const e of evaluateBills(allBills, p, txs, today)) if (e.paid) billTxIds.add(e.paid.txId);
  const usual = usualSpend(periods, txs, billTxIds);

  const expense = categories.filter((c) => c.type === "expense");
  const expenseIds = new Set(expense.map((c) => c.id));
  for (const id of [...usual.keys()]) if (!expenseIds.has(id)) usual.delete(id);
  const budgeted = expense.filter((c) => (c.monthlyBudget ?? 0) > 0);

  const fit = budgetFit({
    income: plan.planner.income,
    goal: plan.settings.savingsGoal,
    buffer: plan.planner.buffer,
    // The bills due this cycle at their highest amounts: the same total as the payday plan's "bills".
    bills: plan.bills.filter((b) => b.due).map((b) => ({ categoryId: b.bill.categoryId, amount: b.bill.amountMax })),
    budgets: budgeted.map((c) => ({ categoryId: c.id, name: c.name, budget: c.monthlyBudget! })),
    usual,
  });

  let live: LiveLimits | null = null;
  if (plan.safe.configured && plan.hasSalary && plan.cycle.source === "salary" && budgeted.length > 0) {
    const cycle = { start: plan.cycle.start, end: to };
    const inCycle = txs.filter((t) => t.type === "expense" && t.date >= cycle.start && t.date <= cycle.end);
    const pace = Math.min(1, plan.cycle.dayNumber / Math.max(1, plan.cycle.daysTotal));
    const budgets: LiveBudget[] = budgeted.map((c) => {
      const mine = plan.bills.filter((b) => b.bill.categoryId === c.id && b.status !== "not_due");
      const paidIds = new Set(mine.flatMap((b) => (b.paid ? [b.paid.txId] : [])));
      const spentRows = inCycle.filter((t) => t.categoryId === c.id);
      return {
        categoryId: c.id,
        budget: c.monthlyBudget!,
        spent: spentRows.reduce((s, t) => s + t.amount, 0),
        billsPaid: spentRows.filter((t) => paidIds.has(t.id)).reduce((s, t) => s + t.amount, 0),
        billsDue: mine.filter((b) => !b.paid).reduce((s, b) => s + b.expected, 0),
      };
    });
    const current = plan.flows.find((f) => !f.complete);
    const budgetIds = new Set(budgeted.map((c) => c.id));
    live = liveLimits({
      budgets,
      safe: plan.safe.safe,
      goal: plan.settings.savingsGoal,
      // With no savings account, nothing is "moved": the goal stays in the spending account all cycle.
      moved: plan.roles.savings ? (current?.deposited ?? 0) : 0,
      unbudgetedUsual: [...usual].filter(([id]) => !budgetIds.has(id)).reduce((s, [, v]) => s + v, 0),
      pace,
    });
  }

  return { fit, live, usualOver: periods.length, usualUnit, hasBudgets: budgeted.length > 0 };
}
