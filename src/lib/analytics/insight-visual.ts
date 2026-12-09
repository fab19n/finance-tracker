import type { DuoName } from "@/components/DuoIcon";
import { formatRMWhole } from "@/lib/money";
import type { Insight, InsightKind, Severity } from "./leakage";

/**
 * Pure helpers behind the "What to fix first" section of Insights: which icon a finding gets, the order the rows
 * come in, and how big a slice of the headline each of the top findings is. Rows in, numbers out.
 */

/**
 * One DuoIcon per kind of finding. A `Record` over `InsightKind`, so adding a kind without an icon is a type error
 * (and `tests/insight-visual.test.ts` fails too). Titles repeat per category and item, so the icon is the only thing
 * the kind decides: the row title is always the finding's own title.
 */
export const KIND_ICON: Record<InsightKind, DuoName> = {
  category_creep: "trend-up",
  small_frequent: "contactless",
  subscriptions: "repeat",
  over_budget: "alert",
  wants_heavy: "bag",
  spike: "bolt",
  weekend: "plan",
  cash_unaccounted: "cash",
  planning_gap: "sliders",
  savings_drawdown: "trend-down",
  savings_spending: "bank",
};

const SEV_RANK: Record<Severity, number> = { high: 0, medium: 1, low: 2 };

/** The word, the shape and the tone of each severity. The shape and the word say it; the colour only agrees. */
export const SEVERITY_VISUAL: Record<Severity, { label: string; shape: "triangle" | "circle" | "diamond"; fill: string; pill: string }> = {
  high: { label: "Heads up", shape: "triangle", fill: "fill-danger", pill: "tag-danger" },
  medium: { label: "Worth a look", shape: "circle", fill: "fill-warn", pill: "tag-warn" },
  // "Good to know" is information, not good news, so it stays neutral.
  low: { label: "Good to know", shape: "diamond", fill: "fill-muted", pill: "bg-card-subtle text-muted" },
};

const byId = (a: Insight, b: Insight) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * The order of the rows: findings with a saving first, the biggest monthly saving on top; then the ones with no figure.
 * Within the same saving (and among the figureless) the more serious one comes first, then the id, so the order never
 * reshuffles between visits. The input is not changed.
 */
export function rankInsights(insights: Insight[]): Insight[] {
  const saves = (i: Insight) => i.monthlySaving > 0;
  return [...insights].sort((a, b) => {
    if (saves(a) !== saves(b)) return saves(a) ? -1 : 1;
    return b.monthlySaving - a.monthlySaving || SEV_RANK[a.severity] - SEV_RANK[b.severity] || byId(a, b);
  });
}

/**
 * The share of the headline total that each of the headline's findings makes up, biggest first, for the stacked bar.
 * Ids that are not in `insights` (or carry no saving) are ignored. The shares add up to exactly 1; nothing to share
 * (no ids, or no money in them) gives an empty list.
 */
export function topShares(headlineIds: string[], insights: Insight[]): { id: string; share: number }[] {
  const wanted = new Set(headlineIds);
  const parts = rankInsights(insights.filter((i) => wanted.has(i.id) && i.monthlySaving > 0));
  const total = parts.reduce((s, i) => s + i.monthlySaving, 0);
  if (total <= 0) return [];
  const shares = parts.map((i) => ({ id: i.id, share: i.monthlySaving / total }));
  // Floating point can leave 0.9999999999: the last slice takes whatever is left.
  const rest = shares.slice(0, -1).reduce((s, p) => s + p.share, 0);
  shares[shares.length - 1].share = Math.max(0, 1 - rest);
  return shares;
}

/** A bar's width as a percentage of the biggest saving on the page; a finding with a saving never shrinks below a sliver. */
export function barPercent(monthlySaving: number, largest: number): number {
  if (monthlySaving <= 0 || largest <= 0) return 0;
  return Math.min(100, Math.max(4, Math.round((monthlySaving / largest) * 100)));
}

/** The one short line under the stacked bar. `counted` findings are in the total, `total` is every finding on the page. */
export function topLine(counted: number, total: number, annual: number): string {
  const year = `about ${formatRMWhole(annual)} a year.`;
  if (counted <= 1) return total <= 1 ? `1 finding, ${year}` : `The biggest of ${total} findings, ${year}`;
  const lead = counted >= total ? `All ${counted} findings` : `Top ${counted} of ${total} findings`;
  return `${lead}, ${year} They overlap, so it is a ceiling.`;
}
