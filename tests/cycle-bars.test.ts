import { describe, expect, it } from "vitest";
import { cycleBars, MAX_PAY_BARS, segmentWidth, type PayBar } from "@/lib/analytics/cycle-bars";
import type { CycleFlow } from "@/lib/plan/savings-flow";

const RM = (n: number) => Math.round(n * 100);
const EXPECTED = RM(5400);

/** A CycleFlow with only the fields the bars read; everything is invented. Amounts in RM. */
function flow(o: {
  start: string;
  end: string;
  complete?: boolean;
  income?: number;
  bills?: number;
  variable?: number;
  drawn?: number;
  gap?: number;
}): CycleFlow {
  const income = RM(o.income ?? 5400);
  const billsPaid = RM(o.bills ?? 0);
  const variable = RM(o.variable ?? 0);
  const drawn = RM(o.drawn ?? 0);
  const planningGap = RM(o.gap ?? 0);
  return {
    start: o.start,
    end: o.end,
    complete: o.complete ?? true,
    income,
    deposited: 0,
    drawn,
    billsPaid,
    billsFromSpending: billsPaid,
    variable,
    spentFromSavings: 0,
    savingsSpendTop: [],
    paydayDeposit: 0,
    leftAfterDeposit: 0,
    planningGap,
    everydayFromSavings: drawn - planningGap,
    netSaved: -drawn,
    trueSaved: income - billsPaid - variable,
    trueRate: income > 0 ? (income - billsPaid - variable) / income : null,
  };
}

// Newest first. 26 Nov - 25 Dec is named December, 27 Oct - 25 Nov November, and so on.
const DEC = { start: "2026-11-26", end: "2026-12-25", complete: false };
const NOV = { start: "2026-10-27", end: "2026-11-25" };
const OCT = { start: "2026-09-26", end: "2026-10-26" };
const SEP = { start: "2026-08-27", end: "2026-09-25" };
const AUG = { start: "2026-07-27", end: "2026-08-26" };
const JUL = { start: "2026-06-26", end: "2026-07-26" };
const JUN = { start: "2026-05-27", end: "2026-06-25" };

const one = (f: CycleFlow, other = flow({ ...NOV, bills: 1, variable: 1 })): PayBar => cycleBars([f, other], { expectedIncome: EXPECTED }).bars[0];
const sum = (b: PayBar) => Object.values(b.segments).reduce((s, v) => s + v, 0);

describe("segment maths", () => {
  it("a normal cycle: bills, everyday and left over add up to the pay", () => {
    const b = one(flow({ ...NOV, complete: true, bills: 2300, variable: 1810 }), flow({ ...OCT, bills: 1, variable: 1 }));
    expect(b.segments).toEqual({ bills: RM(2300), everyday: RM(1810), fromSavings: 0, leftOver: RM(1290), over: 0 });
    expect(b.total).toBe(RM(5400));
    expect(sum(b)).toBe(b.total);
    expect(b.spent).toBe(RM(4110));
    expect(b.income).toBe(RM(5400));
    expect(b.inProgress).toBe(false);
  });

  it("left over is exactly trueSaved when pay landed", () => {
    const f = flow({ ...NOV, bills: 2300, variable: 1810 });
    expect(one(f).segments.leftOver).toBe(f.trueSaved);
  });

  it("an overspent cycle: the spending beyond the pay is Over and the bar is as long as the spending", () => {
    const b = one(flow({ ...NOV, bills: 2300, variable: 3300 }));
    // spent 5600 against 5400: 200 over, painted at the end of the spending (taken from everyday).
    expect(b.segments).toEqual({ bills: RM(2300), everyday: RM(3100), fromSavings: 0, leftOver: 0, over: RM(200) });
    expect(b.total).toBe(RM(5600));
    expect(b.pctLabel).toBe("4% over");
    expect(b.pctTone).toBe("danger");
  });

  it("an overspend bigger than everyday spending reaches into bills", () => {
    const b = one(flow({ ...NOV, income: 1000, bills: 800, variable: 400 }));
    expect(b.segments.over).toBe(RM(200));
    expect(b.segments.everyday).toBe(RM(200));
    expect(b.segments.bills).toBe(RM(800));
    const b2 = one(flow({ ...NOV, income: 600, bills: 800, variable: 400 }));
    expect(b2.segments).toMatchObject({ everyday: 0, bills: RM(600), over: RM(600) });
    expect(b2.total).toBe(RM(1200));
  });

  it("money drawn from savings is its own hatched piece and never left over", () => {
    // Planning gap RM 300 (bills) and RM 200 of everyday spending paid for from savings.
    const f = flow({ ...NOV, bills: 2300, variable: 1700, drawn: 500, gap: 300 });
    const b = one(f);
    expect(b.segments).toEqual({ bills: RM(2000), everyday: RM(1500), fromSavings: RM(500), leftOver: RM(1400), over: 0 });
    // Left over is still income - bills - everyday: the savings top-up does not add to it.
    expect(b.segments.leftOver).toBe(f.trueSaved);
    // Bills + everyday + savings piece = what was really spent: nothing is counted twice.
    expect(b.segments.bills + b.segments.everyday + b.segments.fromSavings).toBe(f.billsPaid + f.variable);
    expect(b.total).toBe(RM(5400));
  });

  it("a top-up bigger than what was spent is capped at the spending", () => {
    const b = one(flow({ ...NOV, bills: 100, variable: 50, drawn: 900, gap: 400 }));
    expect(b.segments.fromSavings).toBe(RM(150));
    expect(b.segments.bills).toBe(0);
    expect(b.segments.everyday).toBe(0);
    expect(b.segments.leftOver).toBe(RM(5250));
  });

  it("overspending funded by savings keeps the hatch where it can and still sums to the spending", () => {
    const b = one(flow({ ...NOV, income: 1000, bills: 700, variable: 700, drawn: 600, gap: 100 }));
    // spent 1400: over 400, taken from what is left of everyday (200), then bills (200); the savings piece stays.
    expect(b.segments.over).toBe(RM(400));
    expect(b.segments.bills + b.segments.everyday + b.segments.fromSavings + b.segments.over).toBe(RM(1400));
    expect(b.segments.fromSavings).toBe(RM(600));
  });
});

describe("the cycle in progress", () => {
  it("is marked, and its left over is what is left so far", () => {
    const { bars } = cycleBars([flow({ ...DEC, bills: 1900, variable: 980 }), flow({ ...NOV, bills: 2300, variable: 1810 })], { expectedIncome: EXPECTED });
    const cur = bars[0];
    expect(cur.inProgress).toBe(true);
    expect(cur.label).toBe("Dec");
    expect(cur.segments.leftOver).toBe(RM(2520));
    expect(cur.pctLabel).toBe("47% left");
    expect(bars[1].inProgress).toBe(false);
    expect(bars[1].pctLabel).toBe("24%");
  });

  it("before pay lands it is measured against the expected pay", () => {
    const { bars } = cycleBars([flow({ ...DEC, income: 0, bills: 1900, variable: 100 }), flow({ ...NOV, bills: 2300, variable: 1810 })], { expectedIncome: EXPECTED });
    expect(bars[0].income).toBe(EXPECTED);
    expect(bars[0].segments.leftOver).toBe(RM(3400));
    expect(bars[0].pctLabel).toBe("63% left");
    expect(bars[0].noPay).toBe(false);
  });

  it("with no pay and no expected pay there is nothing to measure left over against", () => {
    const { bars } = cycleBars([flow({ ...DEC, income: 0, bills: 1900, variable: 100 }), flow({ ...NOV, bills: 2300, variable: 1810 })], { expectedIncome: 0 });
    expect(bars[0].noPay).toBe(true);
    expect(bars[0].segments).toMatchObject({ leftOver: 0, over: 0, bills: RM(1900), everyday: RM(100) });
    expect(bars[0].pctLabel).toBe("no pay");
  });

  it("overspent already: says over, not left", () => {
    const { bars } = cycleBars([flow({ ...DEC, bills: 3000, variable: 2900 }), flow({ ...NOV, bills: 2300, variable: 1810 })], { expectedIncome: EXPECTED });
    expect(bars[0].pctLabel).toBe("9% over");
    expect(bars[0].pctTone).toBe("danger");
  });
});

describe("which cycles are shown", () => {
  it("skips a cycle with no real pay and nothing spent", () => {
    const { bars } = cycleBars(
      [flow({ ...DEC, income: 0 }), flow({ ...NOV, bills: 2300, variable: 1810 }), flow({ ...OCT, bills: 2300, variable: 2050 })],
      { expectedIncome: EXPECTED },
    );
    expect(bars.map((b) => b.label)).toEqual(["Nov", "Oct"]);
  });

  it("a few sen of interest is not pay", () => {
    const { bars } = cycleBars([flow({ ...DEC, income: 0.11 }), flow({ ...NOV, bills: 1, variable: 1 })], { expectedIncome: EXPECTED });
    expect(bars.map((b) => b.label)).toEqual(["Nov"]);
  });

  it("keeps a cycle with pay and nothing spent: all of it is left over", () => {
    const { bars } = cycleBars([flow({ ...DEC }), flow({ ...NOV })], { expectedIncome: EXPECTED });
    expect(bars).toHaveLength(2);
    expect(bars[1].segments.leftOver).toBe(RM(5400));
    expect(bars[1].pctLabel).toBe("100%");
  });

  it("empty input gives no bars", () => {
    expect(cycleBars([], { expectedIncome: EXPECTED })).toEqual({ bars: [], scale: 1 });
  });

  it("caps at the current cycle plus five earlier", () => {
    const all = [DEC, NOV, OCT, SEP, AUG, JUL, JUN].map((r) => flow({ ...r, bills: 2000, variable: 1000 }));
    const { bars } = cycleBars(all, { expectedIncome: EXPECTED });
    expect(MAX_PAY_BARS).toBe(6);
    expect(bars.map((b) => b.label)).toEqual(["Dec", "Nov", "Oct", "Sep", "Aug", "Jul"]);
  });

  it("names each cycle once, in a row from the newest, as Home does", () => {
    const { bars } = cycleBars([DEC, NOV, OCT].map((r) => flow({ ...r, bills: 1, variable: 1 })), { expectedIncome: EXPECTED });
    expect(bars.map((b) => b.key)).toEqual(["2026-12", "2026-11", "2026-10"]);
    // The dates are the real ones, for the Activity link.
    expect(bars[1]).toMatchObject({ from: "2026-10-27", to: "2026-11-25" });
  });
});

describe("scale and labels", () => {
  it("the scale is the largest of any bar's spending or pay", () => {
    const { bars, scale } = cycleBars(
      [flow({ ...NOV, bills: 2300, variable: 1810 }), flow({ ...OCT, income: 5800, bills: 100, variable: 100 }), flow({ ...SEP, bills: 2300, variable: 3300 })],
      { expectedIncome: EXPECTED },
    );
    expect(bars).toHaveLength(3);
    expect(scale).toBe(RM(5800));
    // An overspent bar longer than every pay sets the scale instead.
    const big = cycleBars([flow({ ...NOV, bills: 4000, variable: 4000 }), flow({ ...OCT, bills: 1, variable: 1 })], { expectedIncome: EXPECTED });
    expect(big.scale).toBe(RM(8000));
  });

  it("widths are shares of the scale, so a longer bar is more money", () => {
    expect(segmentWidth(RM(2900), RM(5800))).toBe(50);
    expect(segmentWidth(0, RM(5800))).toBe(0);
    expect(segmentWidth(RM(1), 0)).toBe(10000); // never divides by zero
    expect(segmentWidth(-5, 100)).toBe(0);
  });

  it("left over is a rounded share of the pay", () => {
    // 1290 / 5400 = 23.9%
    expect(one(flow({ ...NOV, bills: 2300, variable: 1810 })).pctLabel).toBe("24%");
    // 1050 / 5400 = 19.4%
    expect(one(flow({ ...NOV, bills: 2300, variable: 2050 })).pctLabel).toBe("19%");
    // Nothing left at exactly the pay.
    expect(one(flow({ ...NOV, bills: 2400, variable: 3000 })).pctLabel).toBe("0%");
  });

  it("over is a rounded share of the pay, never shown as 0% over", () => {
    expect(one(flow({ ...NOV, bills: 2300, variable: 3300 })).pctLabel).toBe("4% over");
    // 1 sen over RM 5,400 rounds to 0, shown as 1% over.
    expect(one(flow({ ...NOV, income: 5400, bills: 2700, variable: 2700.01 })).pctLabel).toBe("1% over");
  });
});
