import { describe, expect, it } from "vitest";
import { PRICE_RISE, paymentsShare } from "@/lib/analytics/commitments";
import type { Recurring } from "@/lib/analytics/recurring";

const rec = (item: string, rm: number, over: Partial<Recurring> = {}): Recurring => ({
  item,
  category: "Bills",
  nature: "need",
  cadence: "monthly",
  amount: rm * 100,
  occurrences: 6,
  firstDate: "2026-01-01",
  lastDate: "2026-11-01",
  monthlyCost: rm * 100,
  annualCost: rm * 1200,
  priceChange: 0,
  active: true,
  ...over,
});

describe("paymentsShare", () => {
  it("shares and rounding: the total over pay, in whole percent", () => {
    const s = paymentsShare([rec("Rent", 900), rec("Phone", 100)], 320_000);
    expect(s.totalMonthly).toBe(100_000);
    expect(s.sharePct).toBe(31); // 31.25
    expect(paymentsShare([rec("A", 10)], 3000).sharePct).toBe(33); // 33.3
    expect(paymentsShare([rec("A", 20)], 3000).sharePct).toBe(67); // 66.7
  });

  it("is null without a pay figure (and for zero or negative pay), but still totals", () => {
    for (const pay of [null, 0, -5]) {
      const s = paymentsShare([rec("Rent", 900)], pay);
      expect(s.sharePct).toBeNull();
      expect(s.totalMonthly).toBe(90_000);
    }
  });

  it("ranks largest first with bars relative to the largest", () => {
    const s = paymentsShare([rec("Gym", 80), rec("Rent", 900), rec("Phone", 450)], 500_000);
    expect(s.rows.map((r) => r.item)).toEqual(["Rent", "Phone", "Gym"]);
    expect(s.rows.map((r) => r.barPct)).toEqual([100, 50, 9]);
  });

  it("folds everything past the top 5 into one 'N more' segment", () => {
    const list = [900, 380, 180, 89, 79, 30, 15, 10].map((rm, i) => rec(`P${i}`, rm));
    const s = paymentsShare(list, 600_000);
    expect(s.segments).toHaveLength(6);
    expect(s.segments.slice(0, 5).every((g) => !g.folded)).toBe(true);
    expect(s.segments[5]).toMatchObject({ item: "3 more", monthly: 5500, folded: true });
    expect(s.rest).toEqual({ count: 3, monthly: 5500 });
    expect(s.rows).toHaveLength(8);
  });

  it("does not fold when there are five or fewer", () => {
    const s = paymentsShare([rec("A", 5), rec("B", 4), rec("C", 3), rec("D", 2), rec("E", 1)], 100_000);
    expect(s.segments).toHaveLength(5);
    expect(s.segments.some((g) => g.folded)).toBe(false);
    expect(s.rest).toEqual({ count: 0, monthly: 0 });
  });

  it("segments add up exactly in sen and to 100 percent", () => {
    const list = [900, 380, 180, 89, 79, 31, 17, 11].map((rm, i) => rec(`P${i}`, rm));
    const s = paymentsShare(list, 600_000);
    expect(s.segments.reduce((t, g) => t + g.monthly, 0)).toBe(s.totalMonthly);
    expect(s.segments.reduce((t, g) => t + g.pct, 0)).toBeCloseTo(100, 6);
  });

  it("flags a price rise from 10% up, with the whole-percent figure", () => {
    expect(PRICE_RISE).toBe(0.1);
    const s = paymentsShare(
      [
        rec("Up12", 100, { priceChange: 0.12 }),
        rec("Edge", 90, { priceChange: 0.1 }),
        rec("Under", 80, { priceChange: 0.099 }),
        rec("Cut", 70, { priceChange: -0.3 }),
        rec("Flat", 60),
      ],
      null,
    );
    const by = Object.fromEntries(s.rows.map((r) => [r.item, r]));
    expect(by.Up12).toMatchObject({ rise: true, risePct: 12 });
    expect(by.Edge).toMatchObject({ rise: true, risePct: 10 });
    expect(by.Under).toMatchObject({ rise: false, risePct: 0 });
    expect(by.Cut.rise).toBe(false);
    expect(by.Flat.rise).toBe(false);
  });

  it("leaves stopped payments out of the count, the rows and the bar", () => {
    const s = paymentsShare([rec("Rent", 900), rec("Old gym", 500, { active: false })], 300_000);
    expect(s.totalMonthly).toBe(90_000);
    expect(s.rows.map((r) => r.item)).toEqual(["Rent"]);
    expect(s.segments.map((g) => g.item)).toEqual(["Rent"]);
    expect(s.sharePct).toBe(30);
  });

  it("passes the bill flag through the caller's predicate without changing the totals", () => {
    const list = [rec("Rent", 900), rec("Phone", 100)];
    const s = paymentsShare(list, 500_000, { isBill: (item) => item === "Rent" });
    expect(s.rows.map((r) => [r.item, r.isBill])).toEqual([
      ["Rent", true],
      ["Phone", false],
    ]);
    expect(s.totalMonthly).toBe(paymentsShare(list, 500_000).totalMonthly);
    expect(paymentsShare(list, 500_000).rows.every((r) => !r.isBill)).toBe(true);
  });

  it("is empty for no payments (and when all are stopped)", () => {
    for (const list of [[], [rec("Gone", 50, { active: false })]]) {
      const s = paymentsShare(list, 300_000);
      expect(s.rows).toEqual([]);
      expect(s.segments).toEqual([]);
      expect(s.totalMonthly).toBe(0);
      expect(s.rest).toEqual({ count: 0, monthly: 0 });
    }
  });
});
