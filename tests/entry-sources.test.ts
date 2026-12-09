import { beforeAll, describe, expect, it, vi } from "vitest";
import type { DB } from "@/db/open";
import { accounts, categories, transactions } from "@/db/schema";

// Swap the Next-specific accessor for a real in-memory database so the actual SQL is exercised.
const h = vi.hoisted(() => ({ db: null as unknown as DB }));
vi.mock("@/db/client", () => ({ getDb: async () => h.db }));

let bank: number;
let cash: number;
let food: number;

beforeAll(async () => {
  const { openDb } = await import("@/db/open");
  h.db = openDb(":memory:");
  bank = h.db.select().from(accounts).all().find((a) => a.type === "bank")!.id;
  cash = h.db.select().from(accounts).all().find((a) => a.type === "cash")!.id;
  food = h.db.select().from(categories).all().find((c) => c.type === "expense")!.id;
  // The default seed must still hold a bank, a cash account and an expense category for these fixtures.
  expect([bank, cash, food].every((id) => Number.isInteger(id))).toBe(true);
  const tx = (date: string, accountId: number, importKey: string | null, type: "income" | "expense" | "transfer" = "expense") =>
    ({ date, type, amount: 1_000, accountId, categoryId: type === "transfer" ? null : food, toAccountId: type === "transfer" ? cash : null, item: "x", importKey }) as const;
  h.db
    .insert(transactions)
    .values([
      tx("2026-09-10", bank, "k0"), // the day before the window
      tx("2026-09-11", bank, "k1"), // first day (inclusive), imported
      tx("2026-10-01", bank, "k2"), // imported
      tx("2026-10-02", bank, null), // typed
      tx("2026-10-03", cash, null), // typed, on cash
      tx("2026-10-04", bank, ""), // an empty key is no fingerprint: typed
      tx("2026-11-01", bank, "k3", "income"), // imported income counts
      tx("2026-11-02", bank, "k4", "transfer"), // transfers never count
      tx("2026-11-03", bank, null, "transfer"),
      tx("2026-12-09", cash, null), // last day (inclusive), typed
      tx("2026-12-10", cash, "k5"), // after the window
    ])
    .run();
});

describe("getEntrySources", () => {
  it("counts imported and typed entries, transfers left out, both ends of the range inclusive", async () => {
    const { getEntrySources } = await import("@/lib/queries/entry-sources");
    expect(await getEntrySources("2026-09-11", "2026-12-09")).toEqual({ imported: 3, typed: 4 });
  });

  it("filters to one account by the entry's own account", async () => {
    const { getEntrySources } = await import("@/lib/queries/entry-sources");
    expect(await getEntrySources("2026-09-11", "2026-12-09", bank)).toEqual({ imported: 3, typed: 2 });
    expect(await getEntrySources("2026-09-11", "2026-12-09", cash)).toEqual({ imported: 0, typed: 2 });
    expect(await getEntrySources("2026-09-11", "2026-12-09", null)).toEqual({ imported: 3, typed: 4 });
  });

  it("an empty range, or an account with nothing in it, gives zeros", async () => {
    const { getEntrySources } = await import("@/lib/queries/entry-sources");
    expect(await getEntrySources("2025-01-01", "2025-01-31")).toEqual({ imported: 0, typed: 0 });
    expect(await getEntrySources("2026-09-11", "2026-12-09", 99_999)).toEqual({ imported: 0, typed: 0 });
  });

  it("matches the window and the figures the page would pass", async () => {
    const { getEntrySources } = await import("@/lib/queries/entry-sources");
    const { trustWindowStart } = await import("@/lib/analytics/trust");
    expect(await getEntrySources(trustWindowStart("2026-12-09"), "2026-12-09")).toEqual({ imported: 3, typed: 4 });
  });
});
