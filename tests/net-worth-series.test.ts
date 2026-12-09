import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { DB } from "@/db/open";
import { accounts, categories, holdings, transactions, valuations } from "@/db/schema";

// Swap the Next-specific accessor for a real in-memory database so the actual SQL is exercised.
const h = vi.hoisted(() => ({ db: null as unknown as DB }));
vi.mock("@/db/client", () => ({ getDb: async () => h.db }));

const TODAY = "2026-12-09";
let ids: { bank: number; cash: number; ewallet: number; inv: number; old: number; salary: number };

beforeAll(async () => {
  const { openDb } = await import("@/db/open");
  h.db = openDb(":memory:");
  const accs = h.db.select().from(accounts).all();
  const cats = h.db.select().from(categories).all();
  const inv = h.db.insert(accounts).values({ name: "VOO", type: "investment", openingBalance: 0 }).returning().get();
  h.db.insert(holdings).values({ accountId: inv.id, product: "sp500_etf", ticker: "VOO" }).run();
  // An archived account holding money: Home leaves it out, so must the curve.
  const old = h.db.insert(accounts).values({ name: "Old", type: "bank", openingBalance: 77_700, archived: true }).returning().get();
  ids = {
    bank: accs.find((a) => a.type === "bank")!.id,
    cash: accs.find((a) => a.type === "cash")!.id,
    ewallet: accs.find((a) => a.type === "ewallet")!.id,
    inv: inv.id,
    old: old.id,
    salary: cats.find((c) => c.name === "Salary")!.id,
  };
  h.db.update(accounts).set({ openingBalance: 100_000 }).where(eq(accounts.id, ids.bank)).run();
  h.db.update(accounts).set({ openingBalance: 2_500 }).where(eq(accounts.id, ids.ewallet)).run();

  h.db
    .insert(transactions)
    .values([
      { date: "2026-08-01", type: "income", amount: 500_000, accountId: ids.bank, categoryId: ids.salary, item: "Salary" },
      { date: "2026-08-03", type: "transfer", amount: 20_000, accountId: ids.bank, toAccountId: ids.cash, note: "ATM" },
      { date: "2026-09-05", type: "transfer", amount: 60_000, accountId: ids.bank, toAccountId: ids.inv, note: "DCA" },
      { date: "2026-10-01", type: "income", amount: 500_000, accountId: ids.bank, categoryId: ids.salary, item: "Salary" },
      { date: "2026-10-09", type: "expense", amount: 1_450, accountId: ids.ewallet, item: "Latte" },
      { date: "2026-11-02", type: "transfer", amount: 15_000, accountId: ids.bank, toAccountId: ids.old, note: "to the archived account" },
      { date: "2026-11-07", type: "transfer", amount: 10_000, accountId: ids.inv, toAccountId: ids.bank, note: "withdrawal" },
      { date: "2026-12-02", type: "expense", amount: 250, accountId: ids.cash, item: "Teh tarik" },
      { date: "2026-12-30", type: "expense", amount: 1_234, accountId: ids.cash, item: "Booked ahead (after today)" },
    ])
    .run();
  h.db
    .insert(valuations)
    .values([
      { accountId: ids.inv, date: "2026-10-31", value: 68_000 },
      { accountId: ids.inv, date: "2026-12-01", value: 59_000 },
    ])
    .run();
});

describe("net worth over time", () => {
  it("ends on exactly the figure Home shows (getNetWorth), to the sen", async () => {
    const { getNetWorth } = await import("@/lib/queries/investments");
    const { getNetWorthSeries } = await import("@/lib/queries/net-worth-series");
    const home = await getNetWorth(TODAY);
    const { points } = await getNetWorthSeries(TODAY);
    const last = points[points.length - 1];
    expect(home.investments).toBeGreaterThan(0); // the test means something: there is an investment in it
    expect(last).toMatchObject({ month: "2026-12", date: TODAY, cash: home.liquid, investments: home.investments, total: home.total });
  });

  it("starts at the first entry and counts month-end balances without the archived account", async () => {
    const { getNetWorthSeries } = await import("@/lib/queries/net-worth-series");
    const { points, undatedOpenings } = await getNetWorthSeries(TODAY);
    expect(points.map((p) => p.month)).toEqual(["2026-08", "2026-09", "2026-10", "2026-11", "2026-12"]);
    expect(undatedOpenings).toBe(true);
    // Aug: bank 100,000 + 500,000 - 200 ATM; cash +200; e-wallet 25 (the archived account's RM 777 is not counted)
    expect(points[0].cash).toBe(100_000 + 500_000 - 20_000 + 20_000 + 2_500);
    // Oct: + the second salary, - a latte, and 600 sent to the investment in Sep
    expect(points[2].cash).toBe(100_000 + 500_000 - 60_000 + 500_000 - 1_450 + 2_500);
    // Nov: 150 went to the archived account (out of net worth), 100 came back from the investment
    expect(points[3].cash).toBe(points[2].cash - 15_000 + 10_000);
    // The investment is a step series: before the first transfer nothing, then what was put in (no valuation yet), the Oct 31
    // valuation, that less the 100 taken out on 7 Nov, and the Dec 1 valuation.
    expect(points.map((p) => p.investments)).toEqual([0, 60_000, 68_000, 58_000, 59_000]);
    expect(points.map((p) => p.total)).toEqual(points.map((p) => p.cash + p.investments));
  });
});
