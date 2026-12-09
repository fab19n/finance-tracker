import { describe, expect, it } from "vitest";
import type { LedgerEntry } from "@/lib/analytics/ledger";
import { lastMonths } from "@/lib/dates";
import {
  FLAT_UNDER,
  MAX_MONTHS,
  netWorthChanges,
  netWorthSeries,
  netWorthShape,
  SHAPE,
  type NetWorthInput,
  type NetWorthPoint,
} from "@/lib/analytics/net-worth";

const BANK = 1;
const CASH = 2;
const SAVINGS = 3; // an account that is NOT counted (archived), the other end of some transfers
const INV = 9; // an investment account: never in `accounts`

let nextId = 1;
const e = (date: string, type: LedgerEntry["type"], amount: number, accountId: number, toAccountId: number | null = null): LedgerEntry => ({
  id: nextId++,
  date,
  type,
  amount,
  accountId,
  toAccountId,
});

const base = (over: Partial<NetWorthInput> = {}): NetWorthInput => ({
  accounts: [
    { id: BANK, opening: 100_000 },
    { id: CASH, opening: 0 },
  ],
  entries: [],
  investments: [],
  today: "2026-12-09",
  ...over,
});

const pt = (month: string, total: number, cash = total, investments = 0): NetWorthPoint => ({ month, date: `${month}-28`, cash, investments, total });

describe("netWorthSeries", () => {
  it("starts at the first entry and adds up month-end balances, the current month ending today", () => {
    const s = netWorthSeries(
      base({
        entries: [
          e("2026-10-03", "income", 500_000, BANK),
          e("2026-10-20", "expense", 50_000, BANK),
          e("2026-11-05", "transfer", 20_000, BANK, CASH), // between two counted accounts: no change to the total
          e("2026-11-06", "expense", 1_000, CASH),
          e("2026-12-01", "income", 500_000, BANK),
        ],
      }),
    );
    expect(s.points.map((p) => p.month)).toEqual(["2026-10", "2026-11", "2026-12"]);
    expect(s.points.map((p) => p.cash)).toEqual([100_000 + 500_000 - 50_000, 550_000 - 1_000, 549_000 + 500_000]);
    expect(s.points[2].date).toBe("2026-12-09");
    expect(s.points[0].date).toBe("2026-10-31");
    expect(s.undatedOpenings).toBe(true);
  });

  it("a transfer to an account that is not counted leaves net worth; one from it brings money in", () => {
    const s = netWorthSeries(
      base({
        entries: [e("2026-11-02", "transfer", 30_000, BANK, SAVINGS), e("2026-12-02", "transfer", 5_000, SAVINGS, BANK)],
      }),
    );
    expect(s.points.map((p) => p.cash)).toEqual([70_000, 75_000]);
  });

  it("an investment is a step series: a flat run, then a jump at the next valuation; before its first point it is 0", () => {
    const s = netWorthSeries(
      base({
        entries: [e("2026-09-02", "income", 10_000, BANK), e("2026-09-10", "transfer", 40_000, BANK, INV)],
        investments: [
          {
            series: [
              { date: "2026-09-10", value: 40_000 },
              { date: "2026-11-15", value: 44_000 },
              { date: "2026-12-09", value: 45_000 },
            ],
            value: 45_000,
          },
        ],
      }),
    );
    expect(s.points.map((p) => p.investments)).toEqual([40_000, 40_000, 44_000, 45_000]);
    expect(s.points.map((p) => p.total)).toEqual([
      70_000 + 40_000, // 100,000 + 10,000 - 40,000 moved out, plus the investment
      70_000 + 40_000,
      70_000 + 44_000,
      70_000 + 45_000,
    ]);
  });

  it("the LAST point is the figure Home shows: every entry counts (even one dated later) and each investment's current value", () => {
    const entries = [
      e("2026-11-02", "income", 200_000, BANK),
      e("2026-12-20", "expense", 7_777, CASH), // dated after today: the balance already includes it
    ];
    const s = netWorthSeries(
      base({
        entries,
        // The series says 50,000 at today, but the current value (valued plus flows since) is what Home adds up.
        investments: [{ series: [{ date: "2026-11-01", value: 30_000 }, { date: "2026-12-09", value: 50_000 }], value: 50_321 }],
      }),
    );
    const home = 100_000 + 200_000 - 7_777 + 50_321;
    expect(s.points[s.points.length - 1].total).toBe(home);
    // November's month-end does not see December's entries.
    expect(s.points[0].cash).toBe(300_000);
  });

  it("keeps at most the last twelve months, each still adding up from the beginning", () => {
    // RM 10 in on the 5th of each of the 24 months 2025-01 .. 2026-12.
    const entries = lastMonths("2026-12", 24).map((m) => e(`${m}-05`, "income", 1_000, BANK));
    const s = netWorthSeries(base({ entries }));
    expect(s.points).toHaveLength(MAX_MONTHS);
    expect(s.points[0].month).toBe("2026-01");
    expect(s.points[s.points.length - 1].total).toBe(100_000 + 24 * 1_000);
    // The entries older than the window are in the first point: 2025-01 .. 2026-01 is 13 of them.
    expect(s.points[0].cash).toBe(100_000 + 13 * 1_000);
  });

  it("a younger book has fewer points; a book with no entries and no valuations has none", () => {
    expect(netWorthSeries(base({ entries: [e("2026-12-02", "income", 1_000, BANK)] })).points).toHaveLength(1);
    const none = netWorthSeries(base());
    expect(none.points).toEqual([]);
    expect(none.undatedOpenings).toBe(true);
  });

  it("an entry dated in the future only still gives the current month", () => {
    const s = netWorthSeries(base({ entries: [e("2027-03-01", "income", 1_000, BANK)] }));
    expect(s.points.map((p) => [p.month, p.cash])).toEqual([["2026-12", 101_000]]);
  });

  it("with no opening balance, nothing is hidden before the first entry", () => {
    const s = netWorthSeries(base({ accounts: [{ id: BANK, opening: 0 }], entries: [e("2026-11-01", "income", 1_000, BANK)] }));
    expect(s.undatedOpenings).toBe(false);
  });

  it("an empty investment account (only today's zero point) starts no history", () => {
    const s = netWorthSeries(base({ entries: [], investments: [{ series: [{ date: "2026-12-09", value: 0 }], value: 0 }] }));
    expect(s.points).toEqual([]);
  });

  it("entries that touch only accounts that are not counted are ignored", () => {
    const s = netWorthSeries(base({ entries: [e("2025-01-01", "expense", 999, SAVINGS), e("2026-11-01", "income", 1_000, BANK)] }));
    expect(s.points[0].month).toBe("2026-11");
  });
});

describe("netWorthChanges", () => {
  const rising = ["2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"].map((m, i) => pt(m, 100_000 + i * 10_000));

  it("compares with the month-end 1, 3 and 6 months before the current month", () => {
    const c = netWorthChanges(rising);
    expect(c.map((x) => [x.months, x.change, x.direction, x.label])).toEqual([
      [1, 10_000, "up", "end of Nov 26"],
      [3, 30_000, "up", "end of Sep 26"],
      [6, 60_000, "up", "end of Jun 26"],
    ]);
  });

  it("shows a chip only when that month exists", () => {
    expect(netWorthChanges(rising.slice(-4)).map((x) => x.months)).toEqual([1, 3]); // Sep..Dec: 6 months back is Jun
    expect(netWorthChanges(rising.slice(-2)).map((x) => x.months)).toEqual([1]);
    expect(netWorthChanges(rising.slice(-1))).toEqual([]);
    expect(netWorthChanges([])).toEqual([]);
  });

  it("a fall is down; a change under half a ringgit is flat", () => {
    expect(netWorthChanges([pt("2026-11", 100_000), pt("2026-12", 90_000)])[0]).toMatchObject({ change: -10_000, direction: "down" });
    expect(netWorthChanges([pt("2026-11", 100_000), pt("2026-12", 100_000 + FLAT_UNDER - 1)])[0].direction).toBe("flat");
    expect(netWorthChanges([pt("2026-11", 100_000), pt("2026-12", 100_000 + FLAT_UNDER)])[0].direction).toBe("up");
  });
});

describe("netWorthShape", () => {
  it("needs two points", () => {
    expect(netWorthShape([pt("2026-12", 5)])).toBeNull();
  });

  it("starts the scale at zero: a bar of 20 against 40 is half as tall", () => {
    const s = netWorthShape([pt("2026-11", 20_000), pt("2026-12", 40_000)])!;
    const base = SHAPE.height - SHAPE.bottom;
    const ys = [...s.totalLine.matchAll(/ (\d+\.\d)/g)].map((m) => Number(m[1]));
    const heights = ys.map((y) => base - y);
    expect(heights[0] / heights[1]).toBeCloseTo(0.5, 1);
    // The end dot is the last point, on the right edge.
    expect(s.end.x).toBe(SHAPE.width - SHAPE.padX);
    expect(s.end.y).toBeCloseTo(SHAPE.top, 1);
  });

  it("stacks investments on cash and only draws them when there are some", () => {
    const flat = netWorthShape([pt("2026-11", 10_000), pt("2026-12", 12_000)])!;
    expect(flat.hasInvestments).toBe(false);
    const stacked = netWorthShape([pt("2026-11", 30_000, 10_000, 20_000), pt("2026-12", 35_000, 12_000, 23_000)])!;
    expect(stacked.hasInvestments).toBe(true);
    // The total line sits above the cash line at the last point.
    const lastY = (d: string) => Number(d.split(" ").pop());
    expect(lastY(stacked.totalLine)).toBeLessThan(lastY(stacked.cashLine));
    expect(stacked.investArea.endsWith("Z")).toBe(true);
  });

  it("a book that dips below zero keeps zero on the scale instead of hiding it", () => {
    const s = netWorthShape([pt("2026-11", -5_000), pt("2026-12", 5_000)])!;
    expect(Number.isFinite(s.end.y)).toBe(true);
    const ys = [...s.cashLine.matchAll(/ (-?\d+\.\d)/g)].map((m) => Number(m[1]));
    expect(ys[0]).toBeGreaterThan(ys[1]);
  });

  it("an all-zero book does not divide by zero", () => {
    const s = netWorthShape([pt("2026-11", 0), pt("2026-12", 0)])!;
    expect(s.totalLine).not.toContain("NaN");
  });
});

describe("NetWorth component", () => {
  const render = async (series: Parameters<typeof netWorthChanges>[0], extra: { owedToYou?: number; undatedOpenings?: boolean } = {}) => {
    const { createElement } = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { NetWorth } = await import("@/components/insights/NetWorth");
    // Intl puts a no-break space after "RM": compare with a plain one.
    return renderToStaticMarkup(createElement(NetWorth, { series: { points: series, undatedOpenings: extra.undatedOpenings ?? false }, owedToYou: extra.owedToYou })).replaceAll(" ", " ");
  };
  const pts = [pt("2026-10", 100_000, 60_000, 40_000), pt("2026-11", 110_000, 62_000, 48_000), pt("2026-12", 125_000, 65_000, 60_000)];

  it("prints Home's figure, a chip per available comparison, the legend and the owed-to-you link only when something is owed", async () => {
    const html = await render(pts, { owedToYou: 18_000, undatedOpenings: true });
    expect(html).toContain("RM 1,250");
    expect(html).toContain("vs end of Nov 26");
    expect(html).not.toContain("vs end of Sep 26"); // no point that far back
    expect(html).toContain("Investments, as last valued");
    expect(html).toContain('href="/plan/shared"');
    expect(html).toContain("RM 180");
    expect(html).toContain("starts at your first entry");
    expect(await render(pts)).not.toContain("/plan/shared");
  });

  it("is a quiet line with one month, and nothing with none", async () => {
    expect(await render(pts.slice(-1))).toContain("second month");
    expect(await render([])).toBe("");
  });
});
