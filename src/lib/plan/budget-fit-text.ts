import { formatRM } from "@/lib/money";
import type { BudgetFit, LiveLimits } from "./budget-fit";

/** The one sentence at the top of the budget check. */
export function fitHeadline(fit: BudgetFit): { text: string; tone: "good" | "warn" | "danger" | "info" } {
  switch (fit.state) {
    case "no-pay":
      return { text: "Set your expected salary, or record one, and this checks your budgets against it.", tone: "info" };
    case "fits":
      return { text: `Your budgets fit, with ${formatRM(fit.gap)} to spare.`, tone: "good" };
    case "tight":
      return { text: `Your budgets fit, but only just: ${formatRM(fit.gap)} to spare.`, tone: "warn" };
    case "over":
      if (fit.noRoom) {
        return {
          text: `Nothing is left for budgets: your bills${fit.goal > 0 ? ", savings goal" : ""} and usual spending already take all your pay. Trimming budgets can't fix that; ${fit.goal > 0 ? "lower the goal or a bill" : "look at the bills"} first.`,
          tone: "danger",
        };
      }
      return { text: `Your budgets add up to ${formatRM(-fit.gap)} more than you have.`, tone: "danger" };
  }
}

/** This cycle's sentence: what the budgets still allow against what keeps the goal. */
export function liveHeadline(live: LiveLimits, goal: number): string {
  const keeps = goal > 0 ? "keeps your savings goal" : "is safe to spend";
  if (live.state === "fits") {
    return `Your budgets still allow ${formatRM(live.budgetsLeft)}, and ${formatRM(Math.max(0, live.available))} ${keeps}. Spend to your budgets.`;
  }
  if (live.available <= 0) {
    return `Your budgets still allow ${formatRM(live.budgetsLeft)}, but nothing more ${keeps}: anything you spend now comes out of ${goal > 0 ? "your goal" : "money you don't have"}.`;
  }
  return `Your budgets still allow ${formatRM(live.budgetsLeft)}, but only ${formatRM(live.available)} ${keeps}. Each budget below is cut to ${Math.round(live.share * 100)}% of what it has left.`;
}
