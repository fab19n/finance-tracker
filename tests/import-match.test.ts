import { describe, expect, it } from "vitest";
import { classifyRows, rowKeys, type ClassifyContext, type ExistingTx } from "@/lib/import/classify";
import { bestPairs, cardDate } from "@/lib/import/match";
import type { StatementRow } from "@/lib/import/types";

// Every name and amount here is invented.
const RM = (n: number) => Math.round(n * 100);
const MAIN = 1;
const WALLET = 2;

const categories = [
  ["Eating Out", "expense"], ["Miscellaneous", "expense"], ["Subscriptions", "expense"], ["Other Income", "income"],
].map(([name, type], i) => ({ id: i + 1, name: name as string, type: type as "income" | "expense" }));

const ctx = (existing: ExistingTx[], over: Partial<ClassifyContext> = {}): ClassifyContext => ({
  accountId: MAIN,
  categories,
  accounts: [{ id: MAIN, type: "bank" }, { id: WALLET, type: "ewallet" }],
  bills: [],
  rules: [],
  existing,
  expectedIncome: 0,
  isSpendingAccount: true,
  ...over,
});

/** A statement in the order given: [day of March 2026, description, RM (negative = out)]. */
const statement = (...lines: [number, string, number][]): StatementRow[] =>
  lines.map(([day, description, rm], index) => ({ index, date: `2026-03-${String(day).padStart(2, "0")}`, description, amount: RM(rm), balance: null, signedBy: "balance" }));

let nextId = 100;
const typed = (day: number, rm: number, item: string | null, over: Partial<ExistingTx> = {}): ExistingTx => ({
  id: nextId++, date: `2026-03-${String(day).padStart(2, "0")}`, amount: RM(rm), type: "expense", accountId: MAIN, toAccountId: null, importKey: null, item, ...over,
});

/** For each line: the entry it stands for and how, or "new". */
const outcome = (rows: StatementRow[], existing: ExistingTx[], over: Partial<ClassifyContext> = {}) =>
  classifyRows(rows, ctx(existing, over)).map((r) => (r.proposal.match ? `${r.proposal.match.kind}:${r.proposal.match.entryId}` : "new"));

describe("one entry stands for one line", () => {
  it("REGRESSION: an entry matched by fingerprint can't also hide a second, identical line", () => {
    const rows = statement([5, "QR CORNER STALL", -5], [5, "QR CORNER STALL", -5]);
    const [first] = rowKeys(rows, MAIN);
    const imported = typed(5, 5, null, { importKey: first });
    expect(outcome(rows, [imported])).toEqual([`imported:${imported.id}`, "new"]);
  });

  it("the fingerprint wins even when a look-alike line comes first", () => {
    const rows = statement([5, "QR OTHER PLACE", -5], [5, "QR CORNER STALL", -5]);
    const keys = rowKeys(rows, MAIN);
    const imported = typed(5, 5, null, { importKey: keys[1] });
    expect(outcome(rows, [imported])).toEqual(["new", `imported:${imported.id}`]);
  });
});

describe("all the lines are weighed together", () => {
  it("REGRESSION: an earlier line a day off doesn't take the entry of a later line on its own day", () => {
    const entry = typed(8, 26, "Road permit");
    expect(outcome(statement([7, "PAYMENT PHONECO", -26], [8, "PAYMENT LICENSING OFFICE", -26]), [entry])).toEqual(["new", `same-day:${entry.id}`]);
  });

  it("a shared name beats an equal amount on a closer day", () => {
    const entry = typed(9, 14, "PhoneCo credit");
    expect(outcome(statement([8, "PAYMENT PHONECO SDN BHD", -14], [9, "QR SOME KIOSK", -14]), [entry])).toEqual([`days-apart:${entry.id}`, "new"]);
  });

  it("pairs as many lines as it can, moving an earlier choice when that frees another", () => {
    // The first line could be either entry; the second only the first one. Both must be paired.
    const near = typed(4, 12, null);
    const far = typed(1, 12, null);
    expect(outcome(statement([3, "QR AAA", -12], [6, "QR BBB", -12]), [near, far])).toEqual([`days-apart:${far.id}`, `days-apart:${near.id}`]);
  });

  it("a transfer you typed goes to the line that reads like one, not to a shop's QR payment", () => {
    const topUp = typed(18, 14, null, { type: "transfer", toAccountId: WALLET });
    const meal = typed(18, 14, "Dinner");
    const rows = statement([17, "DUITNOW QR SOME SHOP", -14], [18, "DUITNOW TO ACCOUNT JANE DOE Fund Transfer", -14]);
    expect(outcome(rows, [meal, topUp])).toEqual([`days-apart:${meal.id}`, `same-day:${topUp.id}`]);
  });

  it("...but a QR line can still be that transfer when nothing else wants it (cash back over a counter)", () => {
    const cashOut = typed(18, 14, null, { type: "transfer", toAccountId: WALLET });
    expect(outcome(statement([18, "DUITNOW QR SOME SHOP", -14]), [cashOut])).toEqual([`same-day:${cashOut.id}`]);
  });

  it("keeps every rejected pair's own proposal, for when you say it is not the same", () => {
    const rows = classifyRows(statement([8, "DUITNOW QR KEDAI ABC", -9]), ctx([typed(8, 9, "Something")]));
    expect(rows[0].proposal).toMatchObject({ kind: "skip", source: "duplicate" });
    expect(rows[0].proposal.asNew).toMatchObject({ kind: "expense", categoryId: 1, item: "Kedai Abc", source: "default" });
  });
});

describe("the day the card was used", () => {
  const LINE = "POS DEBIT 20260310STREAMBOX ONLINE T123 10/03/2026 4899 STREAMBOX";

  it("is read only when the line prints it twice and it is within a week before posting", () => {
    expect(cardDate(LINE, "2026-03-13")).toBe("2026-03-10");
    expect(cardDate("BILL DUE 10/03/2026", "2026-03-13")).toBeNull(); // one form only: could be anything
    expect(cardDate(LINE, "2026-03-09")).toBeNull(); // after posting
    expect(cardDate(LINE, "2026-03-25")).toBeNull(); // too long before
  });

  it("matches an entry typed that day although the bank posted it three days later", () => {
    const entry = typed(10, 27, "Streaming");
    const [row] = classifyRows(statement([13, LINE, -27]), ctx([entry]));
    expect(row.proposal.match).toEqual({ kind: "same-day", entryId: entry.id, days: 0, by: "card" });
    expect(row.proposal.reason).toMatch(/already recorded.*card was used/);
  });

  it("without it, three days is too far", () => {
    expect(outcome(statement([13, "PAYMENT STREAMBOX", -27]), [typed(10, 27, "Streaming")])).toEqual(["new"]);
  });

  it("says nothing about an entry imported from a statement, which carries the posting date", () => {
    expect(outcome(statement([13, LINE, -27]), [typed(10, 27, null, { importKey: "other-file" })])).toEqual(["new"]);
  });
});

describe("several lines that add up to one entry you typed", () => {
  it("pairs a stall's payment and its small second charge with the one entry, and asks you to check", () => {
    const lunch = typed(5, 7.15, "Lunch");
    const rows = classifyRows(statement([5, "QR EXTRA CHARGE", -0.65], [5, "QR NOODLE MAN", -6.5]), ctx([lunch]));
    expect(rows.map((r) => r.proposal.match?.kind)).toEqual(["adds-up", "adds-up"]);
    expect(rows.map((r) => r.proposal.match?.entryId)).toEqual([lunch.id, lunch.id]);
    expect(rows.map((r) => [r.proposal.kind, r.proposal.confidence])).toEqual([["skip", "low"], ["skip", "low"]]);
    // (formatRM puts a non-breaking space after "RM", which \s matches)
    expect(rows[0].proposal.reason).toMatch(/Possibly already in your books: 2 lines add up to "Lunch", RM\s7\.15/);
    expect(rows[0].proposal.asNew?.kind).toBe("expense");
  });

  it("finds the same payee's lines even when another line sits between them", () => {
    const fruit = typed(5, 11, "Fruit");
    const rows = statement([5, "QR FRUIT SELLER", -7], [5, "QR SOMEONE ELSE", -3], [5, "QR FRUIT SELLER", -4]);
    expect(outcome(rows, [fruit])).toEqual([`adds-up:${fruit.id}`, "new", `adds-up:${fruit.id}`]);
  });

  it("never makes a sum from lines that are neither neighbours nor one payee", () => {
    const rows = statement([5, "QR FIRST PLACE", -7], [5, "QR SOMEONE ELSE", -3], [5, "QR THIRD PLACE", -4]);
    expect(outcome(rows, [typed(5, 11, "Fruit")])).toEqual(["new", "new", "new"]);
  });

  it("never adds lines of different days, or money in with money out", () => {
    expect(outcome(statement([5, "QR AAA", -7], [6, "QR BBB", -4]), [typed(5, 11, "x")])).toEqual(["new", "new"]);
    expect(outcome(statement([5, "QR AAA", -15], [5, "FROM BBB", 4]), [typed(5, 11, "x")])).toEqual(["new", "new"]);
  });

  it("never uses an imported entry or a transfer as the total", () => {
    const rows = statement([5, "QR AAA", -7], [5, "QR BBB", -4]);
    expect(outcome(rows, [typed(5, 11, null, { importKey: "other-file" })])).toEqual(["new", "new"]);
    expect(outcome(rows, [typed(5, 11, null, { type: "transfer", toAccountId: WALLET })])).toEqual(["new", "new"]);
  });

  it("on the amounts alone the entry must be dated that day; with matching names, the next day will do", () => {
    const rows = statement([5, "PAYMENT PHONECO", -26], [5, "PAYMENT PHONECO", -9]);
    expect(outcome(rows, [typed(6, 35, "Top up")])).toEqual(["new", "new"]);
    const named = typed(6, 35, "PhoneCo top up");
    expect(outcome(rows, [named])).toEqual([`adds-up:${named.id}`, `adds-up:${named.id}`]);
  });

  it("leaves a line to its own equal entry before making sums", () => {
    const single = typed(5, 7, "Snack");
    const total = typed(5, 11, "Fruit");
    // 7 + 4 would make 11, but the 7 has an entry of its own
    expect(outcome(statement([5, "QR AAA", -7], [5, "QR BBB", -4]), [single, total])).toEqual([`same-day:${single.id}`, "new"]);
  });

  it("between two equal lines, the single entry takes the one that no sum needs", () => {
    // Three top-ups make one entry; a lunch of the same amount as the first top-up belongs to the cafe's line. (The last
    // three lines happen to add up as well, which is why one payee's lines count for more than mere neighbours.)
    const lunch = typed(16, 12, "Lunch");
    const credit = typed(16, 50, "Mobile data");
    const rows = statement([16, "PAYMENT TELCO", -12], [16, "PAYMENT TELCO", -8], [16, "PAYMENT TELCO", -30], [16, "QR ROADSIDE KITCHEN", -12]);
    expect(outcome(rows, [lunch, credit])).toEqual([`adds-up:${credit.id}`, `adds-up:${credit.id}`, `adds-up:${credit.id}`, `same-day:${lunch.id}`]);
  });

  it("a named sum is claimed before an unrelated entry takes one of its lines", () => {
    const licence = typed(8, 26, "Road permit");
    const credit = typed(7, 35, "PhoneCo top up");
    const rows = statement([7, "PAYMENT PHONECO", -26], [7, "PAYMENT PHONECO", -9], [8, "PAYMENT LICENSING OFFICE", -26]);
    expect(outcome(rows, [licence, credit])).toEqual([`adds-up:${credit.id}`, `adds-up:${credit.id}`, `same-day:${licence.id}`]);
  });

  it("stops at four lines", () => {
    const five = statement([5, "QR AAA", -1], [5, "QR BBB", -1], [5, "QR CCC", -1], [5, "QR DDD", -1], [5, "QR EEE", -1]);
    expect(outcome(five, [typed(5, 5, "x")])).toEqual(["new", "new", "new", "new", "new"]);
  });
});

describe("bestPairs", () => {
  it("takes the most pairs, then the least cost", () => {
    // greedy on cost would give 1 -> A and leave 2 with nothing
    expect(bestPairs([{ row: 1, entry: 10, cost: 0 }, { row: 1, entry: 11, cost: 5 }, { row: 2, entry: 10, cost: 1 }])).toEqual(new Map([[1, 11], [2, 10]]));
    // two full pairings: the cheaper one
    expect(
      bestPairs([{ row: 1, entry: 10, cost: 9 }, { row: 1, entry: 11, cost: 1 }, { row: 2, entry: 10, cost: 1 }, { row: 2, entry: 11, cost: 9 }]),
    ).toEqual(new Map([[1, 11], [2, 10]]));
  });
  it("gives an equal claim to the line listed first", () => {
    expect(bestPairs([{ row: 1, entry: 10, cost: 0 }, { row: 2, entry: 10, cost: 0 }])).toEqual(new Map([[1, 10]]));
  });
  it("copes with a long chain of re-pairing", () => {
    const edges = Array.from({ length: 60 }, (_, i) => [{ row: i, entry: i, cost: 1 }, ...(i ? [{ row: i, entry: i - 1, cost: 0 }] : [])]).flat();
    expect(bestPairs(edges).size).toBe(60);
  });
});
