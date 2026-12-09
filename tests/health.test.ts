import { describe, expect, it } from "vitest";
import {
  BUDGETS_LOW_OVER_SHARE,
  FIXED_HREF,
  RUNWAY_HREF,
  SET_PAY_HREF,
  scorecard,
  type HealthInput,
  type HealthKey,
  type HealthTile,
} from "@/lib/analytics/health";
import type { BudgetRow } from "@/lib/analytics/summary";
import { ringDash, tickLine } from "@/components/insights/RingGauge";
import { row } from "./helpers";

const MONTH = "2026-10";

/** Pay of RM 5,000 on the 1st, then spending of `spent` RM. */
const rowsFor = (pay: number, spent: number) => [
  row({ date: "2026-10-01", rm: pay, type: "income", cat: "Salary" }),
  ...(spent > 0 ? [row({ date: "2026-10-05", rm: spent })] : []),
];

const base = (over: Partial<HealthInput> = {}): HealthInput => ({
  rows: rowsFor(5000, 3000),
  month: MONTH,
  inProgress: false,
  expectedIncome: 500000,
  fixed: { billsMonthly: 150000, regular: [], isBill: () => false },
  budgets: [],
  runway: null,
  ...over,
});

const tile = (input: HealthInput, key: HealthKey): HealthTile | undefined => scorecard(input).find((t) => t.key === key);

const budget = (status: BudgetRow["status"], id = 1): BudgetRow => ({
  categoryId: id,
  name: `Cat ${id}`,
  icon: "",
  budget: 10000,
  spent: 5000,
  used: 0.5,
  pace: 0.5,
  projected: 10000,
  billsPaid: 0,
  billsDue: 0,
  settled: false,
  status,
});

describe("Left over", () => {
  const at = (spent: number, over: Partial<HealthInput> = {}) => tile(base({ rows: rowsFor(5000, spent), ...over }), "left-over")!;

  it("is On track from 20% of pay up, Watch from 10%, Low under 10%", () => {
    expect(at(4000)).toMatchObject({ fig: "20%", state: "On track", tone: "good" });
    expect(at(4001)).toMatchObject({ fig: "20%", state: "On track" }); // 19.98%: judged on the figure you read
    expect(at(4050)).toMatchObject({ fig: "19%", state: "Watch", tone: "warn" });
    expect(at(4500)).toMatchObject({ fig: "10%", state: "Watch" });
    expect(at(4550)).toMatchObject({ fig: "9%", state: "Low", tone: "danger" });
  });

  it("fills the ring with the share left and puts the tick at the 20% guide", () => {
    const t = at(3800);
    expect(t.pct).toBeCloseTo(0.24);
    expect(t.tick).toBeCloseTo(0.2);
  });

  it("overspent: a minus figure, an empty ring, Low", () => {
    const t = at(5600);
    expect(t.fig).toBe("−12%");
    expect(t.pct).toBe(0);
    expect(t.state).toBe("Low");
    expect(t.hint).toMatch(/spent more than came in/);
  });

  it("spent nothing: the whole pay is left, a full ring, On track", () => {
    const t = at(0);
    expect(t.fig).toBe("100%");
    expect(t.pct).toBe(1);
    expect(t.state).toBe("On track");
  });

  it("a period still in progress shows the figure but gives no verdict", () => {
    const t = at(4800, { inProgress: true });
    expect(t).toMatchObject({ fig: "4%", state: "So far", tone: "muted" });
    expect(at(1000, { inProgress: true })).toMatchObject({ state: "So far", tone: "muted" });
    expect(at(1000, { inProgress: true }).aria).toMatch(/no verdict yet/);
  });

  it("no pay: a neutral tile, no figure and no verdict", () => {
    const none = tile(base({ rows: rowsFor(0, 800), inProgress: true }), "left-over")!;
    expect(none).toMatchObject({ fig: "–", pct: 0, tick: null, tone: "muted", state: "No pay yet" });
    // A finished period with no pay is "No pay", not "yet".
    expect(tile(base({ rows: rowsFor(0, 800) }), "left-over")!.state).toBe("No pay");
  });

  it("a few sen of interest or a friend's RM 22 payback is not pay", () => {
    const rows = [row({ date: "2026-10-02", rm: 0.11, type: "income", cat: "Interest" }), row({ date: "2026-10-03", rm: 22, type: "income" }), row({ date: "2026-10-04", rm: 90 })];
    expect(tile(base({ rows }), "left-over")).toMatchObject({ tone: "muted", fig: "–" });
  });

  it("with no expected pay set, any pay of RM 5 or more counts", () => {
    expect(tile(base({ rows: rowsFor(6, 0), expectedIncome: 0 }), "left-over")).toMatchObject({ fig: "100%" });
    expect(tile(base({ rows: rowsFor(4, 0), expectedIncome: 0 }), "left-over")).toMatchObject({ fig: "–" });
  });

  it("transfers never reach it (the rows are flow rows) and only the month asked for counts", () => {
    const rows = [...rowsFor(5000, 1000), row({ date: "2026-09-10", rm: 4000 })];
    expect(tile(base({ rows }), "left-over")!.fig).toBe("80%");
  });

  it("leads where the page says, else nowhere", () => {
    expect(at(1000).href).toBeNull();
    expect(at(1000, { hrefs: { "left-over": "/transactions?x=1" } }).href).toBe("/transactions?x=1");
  });
});

describe("Fixed", () => {
  const at = (billsMonthly: number, over: Partial<HealthInput> = {}) => tile(base({ fixed: { billsMonthly, regular: [], isBill: () => false }, ...over }), "fixed")!;

  it("is On track under 50% of pay, Watch from 50 to 65, Low above", () => {
    expect(at(245000)).toMatchObject({ fig: "49%", state: "On track", tone: "good" });
    expect(at(250000)).toMatchObject({ fig: "50%", state: "Watch", tone: "warn" });
    expect(at(325000)).toMatchObject({ fig: "65%", state: "Watch" });
    expect(at(330000)).toMatchObject({ fig: "66%", state: "Low", tone: "danger" });
  });

  it("puts the tick at 50% and clamps the ring at full", () => {
    expect(at(150000).tick).toBeCloseTo(0.5);
    expect(at(150000).pct).toBeCloseTo(0.3);
    expect(at(900000).pct).toBe(1);
    expect(at(900000).fig).toBe("180%");
  });

  it("adds regular payments that are not bills, and never counts a bill twice", () => {
    const regular = [
      { item: "Gym", monthlyCost: 10000 },
      { item: "Netflix", monthlyCost: 5000 },
    ];
    const t = at(150000, { fixed: { billsMonthly: 150000, regular, isBill: (i) => i === "Netflix" } });
    // 1,500 bills + 100 gym = 1,600 of 5,000
    expect(t.fig).toBe("32%");
    expect(t.hint).toContain("RM");
    expect(t.hint).toContain("1,600");
    const both = at(0, { fixed: { billsMonthly: 150000, regular, isBill: () => true } });
    expect(both.fig).toBe("30%");
  });

  it("uses the pay that landed in the period, not the expected pay", () => {
    const t = at(150000, { rows: rowsFor(3000, 0), expectedIncome: 500000 });
    expect(t.fig).toBe("50%");
    expect(t.hint).not.toMatch(/expected/);
  });

  it("falls back to the expected pay while no paycheck has landed, and says so", () => {
    const t = at(150000, { rows: rowsFor(0, 400), expectedIncome: 500000 });
    expect(t.fig).toBe("30%");
    expect(t.aria).toMatch(/expected pay/);
  });

  it("asks you to set your pay when there is neither, and links to Settings", () => {
    const t = at(150000, { rows: rowsFor(0, 400), expectedIncome: 0 });
    expect(t).toMatchObject({ fig: "–", state: "Set your pay", tone: "muted", href: SET_PAY_HREF, tick: null });
    // Even when the page names another place, the missing pay is the thing to fix.
    expect(at(150000, { rows: rowsFor(0, 0), expectedIncome: 0, hrefs: { fixed: "/elsewhere" } }).href).toBe(SET_PAY_HREF);
  });

  it("no bills and no regular payments: neutral, never a made-up On track", () => {
    const t = at(0);
    expect(t).toMatchObject({ state: "No bills yet", tone: "muted", fig: "0%", pct: 0 });
  });

  it("links to the Bills page by default", () => {
    expect(at(150000).href).toBe(FIXED_HREF);
    expect(at(150000, { hrefs: { fixed: null } }).href).toBeNull();
  });
});

describe("Budgets", () => {
  const at = (statuses: BudgetRow["status"][], over: Partial<HealthInput> = {}) =>
    tile(base({ budgets: statuses.map((s, i) => budget(s, i + 1)), ...over }), "budgets");

  it("is left out when no category has a budget", () => {
    expect(at([])).toBeUndefined();
    expect(scorecard(base()).map((t) => t.key)).toEqual(["left-over", "fixed"]);
  });

  it("all on track: On track, a full ring", () => {
    expect(at(["ok", "ok", "ok"])).toMatchObject({ fig: "3/3", pct: 1, state: "On track", tone: "good", tick: null, hint: "all within budget" });
  });

  it("one or two off: Watch", () => {
    expect(at(["ok", "ok", "ok", "ok", "ok", "over", "watch"])).toMatchObject({ fig: "5/7", state: "Watch", tone: "warn" });
    expect(at(["ok", "ok", "ok", "watch"])).toMatchObject({ fig: "3/4", state: "Watch" });
  });

  it("exactly half off is still Watch; more than half is Low", () => {
    expect(BUDGETS_LOW_OVER_SHARE).toBe(0.5);
    expect(at(["ok", "over"])).toMatchObject({ state: "Watch" });
    expect(at(["ok", "over", "over"])).toMatchObject({ state: "Low", tone: "danger" });
    expect(at(["over"])).toMatchObject({ state: "Low" });
    expect(at(["watch", "over", "ok", "ok", "watch", "over", "over"])).toMatchObject({ state: "Low" });
  });

  it("watch counts as off, and the hint tells over from heading over", () => {
    const t = at(["ok", "ok", "ok", "over", "watch", "watch"])!;
    expect(t.fig).toBe("3/6");
    expect(t.pct).toBeCloseTo(0.5);
    expect(t.hint).toBe("1 over budget, 2 heading over");
    expect(at(["ok", "watch"])!.hint).toBe("1 heading over");
  });

  it("an in-progress period still gets a verdict (the projection is the budget's own)", () => {
    expect(at(["ok", "ok"], { inProgress: true })!.state).toBe("On track");
  });
});

describe("Runway", () => {
  const at = (monthsCovered: number, over: Partial<HealthInput> = {}) =>
    tile(base({ runway: { monthsCovered, goalMonths: 3, known: true }, ...over }), "runway");

  it("is left out without a runway, before there is spending to measure, or with no goal", () => {
    expect(tile(base(), "runway")).toBeUndefined();
    expect(tile(base({ runway: { monthsCovered: 0, goalMonths: 3, known: false } }), "runway")).toBeUndefined();
    expect(tile(base({ runway: { monthsCovered: 5, goalMonths: 0, known: true } }), "runway")).toBeUndefined();
  });

  it("is On track at the goal, Watch from one month to the goal, Low under one month", () => {
    expect(at(3)).toMatchObject({ fig: "3.0 mo", state: "On track", tone: "good" });
    expect(at(2.96)).toMatchObject({ fig: "3.0 mo", state: "On track" }); // judged on what it prints
    expect(at(2.4)).toMatchObject({ fig: "2.4 mo", state: "Watch", tone: "warn" });
    expect(at(1)).toMatchObject({ state: "Watch" });
    expect(at(0.94)).toMatchObject({ fig: "0.9 mo", state: "Low", tone: "danger" });
    expect(at(0)).toMatchObject({ fig: "0.0 mo", state: "Low", pct: 0 });
  });

  it("scales the ring to twice the goal, with the tick at the goal", () => {
    const t = at(2.4)!;
    expect(t.pct).toBeCloseTo(0.4);
    expect(t.tick).toBeCloseTo(0.5);
    expect(at(3)!.pct).toBeCloseTo(0.5);
    expect(at(6)!.pct).toBe(1);
    expect(at(20)!.pct).toBe(1);
  });

  it("a negative balance reads as zero months, not a negative ring", () => {
    expect(at(-2)).toMatchObject({ fig: "0.0 mo", pct: 0, state: "Low" });
  });

  it("drops the decimal from ten months up, so the figure fits the ring", () => {
    expect(at(12.4)!.fig).toBe("12 mo");
  });

  it("says the goal in the hint and links to Invest", () => {
    expect(at(2.4)!.hint).toBe("of spending covered · goal 3 mo");
    expect(at(2.4)!.href).toBe(RUNWAY_HREF);
  });

  it("a goal under one month has no Watch band", () => {
    const t = tile(base({ runway: { monthsCovered: 0.8, goalMonths: 0.5, known: true } }), "runway")!;
    expect(t.state).toBe("On track");
  });
});

describe("the scorecard as a whole", () => {
  it("keeps the order Left over, Fixed, Budgets, Runway", () => {
    const all = scorecard(base({ budgets: [budget("ok")], runway: { monthsCovered: 4, goalMonths: 3, known: true } }));
    expect(all.map((t) => t.key)).toEqual(["left-over", "fixed", "budgets", "runway"]);
  });

  it("never calls the figure Kept or reuses Safe to spend", () => {
    const all = scorecard(base({ budgets: [budget("ok")], runway: { monthsCovered: 4, goalMonths: 3, known: true } }));
    const text = JSON.stringify(all);
    expect(text).not.toMatch(/kept/i);
    expect(text).not.toMatch(/safe to spend/i);
  });

  it("every tile is plain data with a ring in range and a spoken label", () => {
    const all = scorecard(base({ budgets: [budget("over")], runway: { monthsCovered: 4, goalMonths: 3, known: true } }));
    for (const t of all) {
      expect(t.pct).toBeGreaterThanOrEqual(0);
      expect(t.pct).toBeLessThanOrEqual(1);
      if (t.tick !== null) expect(t.tick).toBeGreaterThan(0);
      expect(t.aria.length).toBeGreaterThan(10);
      expect(t.state.length).toBeGreaterThan(0);
    }
  });

  it("an empty book gives neutral tiles and no crash", () => {
    const all = scorecard(base({ rows: [], expectedIncome: 0, fixed: { billsMonthly: 0, regular: [], isBill: () => false } }));
    expect(all.map((t) => t.tone)).toEqual(["muted", "muted"]);
  });
});

describe("ring geometry", () => {
  it("draws nothing for an empty ring and a full circle for a full one", () => {
    expect(ringDash(0)).toBeNull();
    expect(ringDash(-1)).toBeNull();
    expect(ringDash(Number.NaN)).toBeNull();
    const [filled, whole] = ringDash(1)!.split(" ").map(Number);
    expect(filled).toBeCloseTo(whole);
    expect(ringDash(5)).toBe(ringDash(1));
    const [half] = ringDash(0.5)!.split(" ").map(Number);
    expect(half).toBeCloseTo(whole / 2, 0);
  });

  it("puts the tick at 12 o'clock for 0, at 3 for a quarter and at 6 for a half", () => {
    const top = tickLine(0);
    expect(top.x1).toBeCloseTo(36, 0);
    expect(top.y1).toBeGreaterThan(top.y2); // inner end is lower than the outer end
    const right = tickLine(0.25);
    expect(right.y1).toBeCloseTo(36, 0);
    expect(right.x2).toBeGreaterThan(right.x1);
    const bottom = tickLine(0.5);
    expect(bottom.x1).toBeCloseTo(36, 0);
    expect(bottom.y2).toBeGreaterThan(bottom.y1);
  });
});
