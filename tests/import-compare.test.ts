import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import type { DB } from "@/db/open";
import { accounts, categories, transactions } from "@/db/schema";
import type { BookEntry, PreviewOk } from "@/lib/import/api-types";
import { booksAfter, canUnpair, confirmPair, leftoverEntries, nearEntries, pairAgain, pairsOf, unpair, type CompareRow } from "@/lib/import/compare";
import { commitRows } from "@/lib/import/commit";
import { booksBalanceBefore } from "@/lib/import/books";
import { buildPreview } from "@/lib/import/preview";

// The real pipeline against a real in-memory database. Every name and amount is invented.
const h = vi.hoisted(() => ({ db: null as unknown as DB }));
vi.mock("@/db/client", () => ({ getDb: async () => h.db }));

const RM = (n: number) => Math.round(n * 100);
let main: number;
const cat = (name: string) => h.db.select().from(categories).where(eq(categories.name, name)).get()!.id;
const type = (date: string, rm: number, item: string) =>
  h.db.insert(transactions).values({ date, type: "expense", amount: RM(rm), accountId: main, categoryId: cat("Eating Out"), item }).returning().get().id;

beforeEach(async () => {
  const { openDb } = await import("@/db/open");
  h.db = openDb(":memory:");
  main = h.db.select().from(accounts).all().find((a) => a.type === "bank")!.id;
  h.db.update(accounts).set({ openingBalance: RM(500) }).where(eq(accounts.id, main)).run();
});

const STATEMENT = `
BEGINNING BALANCE 500.00
05/03/26 DUITNOW QR NOODLE MAN 6.50- 493.50
05/03/26 DUITNOW QR EXTRA CHARGE 0.65- 492.85
06/03/26 DUITNOW QR CORNER KIOSK 4.00- 488.85
07/03/26 DUITNOW QR BOOK SHOP 20.00- 468.85
`.trim();

async function preview(text = STATEMENT, over: Partial<Parameters<typeof buildPreview>[1]> = {}): Promise<PreviewOk> {
  const r = await buildPreview(h.db, { accountId: main, text, expectedIncome: 0, ...over });
  if (!r.ok) throw new Error(r.error);
  return r;
}

/** As the review screen starts out. */
const edit = (p: PreviewOk): CompareRow[] =>
  p.rows.map((r) => ({
    ...r,
    kind: r.proposal.kind,
    categoryId: r.proposal.categoryId,
    item: r.proposal.item,
    billId: r.proposal.billId,
    shareId: r.proposal.shareId,
    transferAccountId: r.proposal.transferAccountId,
    remember: false,
    edited: false,
    confirmed: false,
    watch: false,
  }));

const save = (p: PreviewOk, rows: CompareRow[]) =>
  commitRows(h.db, {
    accountId: main,
    setOpeningBalance: null,
    rows: rows.map((r) => ({
      key: r.key, date: r.date, amount: r.amount, description: p.rows.find((x) => x.key === r.key)!.description, kind: r.kind,
      categoryId: r.categoryId, item: r.item, billId: r.billId, shareId: r.shareId, transferAccountId: r.transferAccountId, remember: false,
    })),
  });

describe("the books beside the statement", () => {
  it("sends each entry that a line stands for, the ones no line stands for, and where the balance stands", async () => {
    const lunch = type("2026-03-05", 7.15, "Lunch");
    const kiosk = type("2026-03-06", 4, "Drink");
    const cash = type("2026-03-06", 8, "Paid in cash really");
    const p = await preview();
    expect(p.books.map((b) => [b.id, b.amount, b.typed, b.inRange])).toEqual([[lunch, -RM(7.15), true, true], [kiosk, -RM(4), true, true], [cash, -RM(8), true, true]]);
    expect(p.tally).toEqual({ date: "2026-03-07", bank: RM(468.85), books: RM(500 - 7.15 - 4 - 8) });
    expect(p.stats).toMatchObject({ duplicates: 3, fresh: 1, needsReview: 3 }); // the two halves of the lunch, and the new line

    const rows = edit(p);
    const pairs = pairsOf(rows, p.books);
    expect(pairs.map((x) => [x.entry.id, x.kind, x.rows.length, x.unsure])).toEqual([[lunch, "adds-up", 2, true], [kiosk, "same-day", 1, false]]);
    expect(leftoverEntries(p.books, rows).map((e) => e.id)).toEqual([cash]);
    // importing the one new line leaves the books out by exactly the entry no line stands for
    expect(booksAfter(p.tally!, rows) - p.tally!.bank).toBe(-RM(8));
  });

  it("the figure it promises is the balance the save really leaves", async () => {
    type("2026-03-05", 7.15, "Lunch");
    type("2026-03-06", 4, "Drink");
    const p = await preview();
    const rows = edit(p);
    expect(booksAfter(p.tally!, rows)).toBe(p.tally!.bank); // ties
    expect(save(p, rows)).toMatchObject({ ok: true, imported: 1 });
    expect(booksBalanceBefore(h.db, main, "2026-03-08")).toBe(p.tally!.bank);
  });

  it("an entry typed after the statement's last day still counts for the line it stands for", async () => {
    type("2026-03-08", 20, "Books"); // the bank dates it the 7th
    const p = await preview();
    expect(booksAfter(p.tally!, edit(p))).toBe(p.tally!.bank);
  });

  it("an entry typed before the statement began is not mistaken for a gap in the books", async () => {
    const early = type("2026-03-04", 6.5, "Noodles"); // the bank dates it the 5th
    const p = await preview();
    expect(p.rows[0].proposal.match).toMatchObject({ entryId: early, kind: "days-apart" });
    expect(p.accountCheck).toBeNull();
    expect(booksAfter(p.tally!, edit(p))).toBe(p.tally!.bank);
  });

  it("has nothing to compare when the statement gives no balance", async () => {
    const p = await preview("Date,Description,Amount\n05/03/2026,NOODLE MAN,-6.50\n06/03/2026,KIOSK,-4.00");
    expect(p.tally).toBeNull();
  });
});

describe("saying a pair is, or is not, the same payment", () => {
  it("rejecting a sum releases all of its lines, and the balance shows the entry is then counted twice", async () => {
    const lunch = type("2026-03-05", 7.15, "Lunch");
    const p = await preview();
    const rejected = unpair(edit(p), lunch);
    expect(rejected.slice(0, 2).map((r) => [r.kind, r.proposal.source, !!r.paired])).toEqual([["expense", "default", true], ["expense", "default", true]]);
    expect(leftoverEntries(p.books, rejected).map((e) => e.id)).toEqual([lunch]);
    expect(booksAfter(p.tally!, rejected) - p.tally!.bank).toBe(-RM(7.15));

    const back = pairAgain(rejected, lunch);
    expect(back.slice(0, 2).map((r) => [r.kind, r.proposal.source, r.confirmed, r.paired])).toEqual([["skip", "duplicate", true, null], ["skip", "duplicate", true, null]]);
    expect(pairsOf(back, p.books)[0].unsure).toBe(false);
    expect(booksAfter(p.tally!, back)).toBe(p.tally!.bank);
  });

  it("confirming answers for every line of the sum", async () => {
    const lunch = type("2026-03-05", 7.15, "Lunch");
    const rows = confirmPair(edit(await preview()), lunch);
    expect(rows.map((r) => r.confirmed)).toEqual([true, true, false, false]);
  });

  it("a line imported before can't be rejected, and switching it on adds nothing", async () => {
    const first = await preview();
    save(first, edit(first));
    const again = await preview();
    const rows = edit(again);
    expect(rows.every((r) => r.proposal.match?.kind === "imported" && !canUnpair(r.proposal))).toBe(true);
    const forced = rows.map((r) => ({ ...r, kind: "expense" as const }));
    expect(booksAfter(again.tally!, forced)).toBe(again.tally!.bank);
    expect(unpair(rows, rows[0].proposal.match!.entryId)).toEqual(rows);
  });
});

describe("close entries, as hints", () => {
  const entry = (id: number, date: string, rm: number): BookEntry => ({ id, date, amount: RM(rm), label: `e${id}`, typed: true, inRange: true });
  const line = { date: "2026-03-10", amount: -RM(15) };

  it("offers the same amount within a week, or within RM 1 a day either side, closest first", () => {
    const left = [entry(1, "2026-03-11", -15.5), entry(2, "2026-03-16", -15), entry(3, "2026-03-18", -15), entry(4, "2026-03-12", -15.5), entry(5, "2026-03-10", -17), entry(6, "2026-03-10", 15)];
    expect(nearEntries(line, left).map((e) => e.id)).toEqual([2, 1]);
  });
});
