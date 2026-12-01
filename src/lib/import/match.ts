import { descriptionMatchesBill, normalizeName, type BillDef } from "@/lib/plan/bills";
import { stripBoilerplate } from "./boilerplate";
import type { StatementRow } from "./types";

/**
 * Which book entry does each statement line already stand for? All the lines are weighed TOGETHER: taking them one at a
 * time from the top lets an early line grab the entry a later line fits far better, and the later one then looks new.
 *
 * In order of how much each proves:
 *   1. the very line was imported before (its fingerprint)
 *   2. one entry, one line, and the names agree ("PhoneCo top up" and "PHONECO SDN BHD")
 *   3. several lines of one day that add up to one entry you typed, and every name agrees
 *   4. one entry, one line, on the amount and date alone
 *   5. several lines of one day that add up to one entry you typed, on the amounts alone
 * Within 2 and 4 the most lines possible are paired, with the least total date difference. An entry is used ONCE.
 *
 * Pure: no database, no clock.
 */

export type ExistingTx = {
  id: number;
  date: string;
  amount: number; // positive
  type: "income" | "expense" | "transfer";
  accountId: number;
  toAccountId: number | null;
  importKey: string | null;
  /** What it was recorded from, for showing it back to you. */
  note?: string | null;
  /** What you called it: used to tell apart two entries of the same amount. */
  item?: string | null;
  merchant?: string | null;
  billId?: number | null;
};

export type Match = {
  /** adds-up = this line and others of the same day together make one entry you typed. */
  kind: "imported" | "same-day" | "days-apart" | "adds-up";
  entryId: number;
  /** Days between the entry and this line, counting from whichever of the line's two dates is nearer. */
  days: number;
  /** "card": the nearer date is the day the card was used, printed on the line, not the day the bank posted it. */
  by: "posted" | "card";
};

export type MatchContext = {
  accountId: number;
  existing: ExistingTx[];
  bills: BillDef[];
  /** Does this line read as money moving between accounts (see classify.ts)? */
  transferLike: (row: StatementRow) => boolean;
  /** The payee of a line, "" when nothing identifies one. */
  payeeOf: (description: string) => string;
};

/** An entry typed by hand may be this many days from the line; a transfer's two sides post on different days. */
export const TYPED_DAYS = 2;
export const TRANSFER_DAYS = 3;
/** A card payment posts up to this long after the card was used. */
export const CARD_POSTING_DAYS = 7;
/** ...and an entry typed on the day the card was used may be this far from it. */
export const CARD_DAYS = 1;
/** The most lines one typed entry is allowed to be the sum of. */
const MAX_PARTS = 4;
/** A payee with more lines than this on one day is not searched for sums (the combinations explode, and prove little). */
const MAX_SAME_PAYEE = 12;

export const dayDiff = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;

/**
 * The day the card was used, when the bank prints it on the line. It is only believed when the line carries it TWICE, in
 * two forms ("POS DEBIT 20260301SHOPNAME ... 01/03/2026"), and it falls within a week before the posting date: a single
 * date in a description could be anything (a bill's due date, a month being paid for).
 */
export function cardDate(description: string, posted: string): string | null {
  for (const m of description.matchAll(/(?<!\d)(\d{2})\/(\d{2})\/(\d{4})(?!\d)/g)) {
    const [, day, month, year] = m;
    if (!description.includes(`${year}${month}${day}`)) continue;
    const iso = `${year}-${month}-${day}`;
    const lag = (Date.parse(posted) - Date.parse(iso)) / 86_400_000;
    if (lag >= 0 && lag <= CARD_POSTING_DAYS) return iso;
  }
  return null;
}

// Words that say what kind of thing it was, or where, not WHO: sharing one of these proves nothing.
const GENERIC = new Set(
  (
    "account bank bill bills breakfast cafe credit damansara debit dinner drink drinks duitnow enterprise expense expenses family food from fuel fund " +
    "groceries grocery jaya kuala lumpur lunch malam mart meal monthly mydebit pasar payment perak petaling purchase purchases reload restaurant restoran " +
    "salary saving savings selangor share shop store subscription subscriptions supper topup trading transfer with your"
  ).split(" "),
);

const words = (s: string) => normalizeName(s).split(" ").filter((w) => w.length >= 4 && !GENERIC.has(w) && !/^\d+$/.test(w));

/** Do the entry and the line name the same payee? A word of one begins a word of the other, or it is the entry's bill. */
export function sharesName(entry: ExistingTx, description: string, bills: BillDef[]): boolean {
  const bill = entry.billId ? bills.find((b) => b.id === entry.billId) : undefined;
  if (bill && descriptionMatchesBill(bill, description)) return true;
  const line = words(stripBoilerplate(description));
  return words(`${entry.item ?? ""} ${entry.merchant ?? ""}`).some((w) => line.some((l) => l.startsWith(w) || w.startsWith(l)));
}

export type Edge = { row: number; entry: number; cost: number };

/**
 * The most pairs possible and, among those, the cheapest: each round adds one pair along the cheapest path from an
 * unpaired line to an unused entry, which may move earlier pairs onto other entries (successive shortest paths).
 * Equal costs go to the line listed first.
 */
export function bestPairs(edges: readonly Edge[]): Map<number, number> {
  const byRow = new Map<number, Edge[]>();
  for (const e of edges) {
    const list = byRow.get(e.row);
    if (list) list.push(e);
    else byRow.set(e.row, [e]);
  }
  const rowPair = new Map<number, Edge>();
  const entryPair = new Map<number, Edge>();
  for (;;) {
    const rowCost = new Map<number, number>();
    const entryCost = new Map<number, number>();
    const reachedBy = new Map<number, Edge>();
    const queue: number[] = [];
    for (const row of byRow.keys()) {
      if (rowPair.has(row)) continue;
      rowCost.set(row, 0);
      queue.push(row);
    }
    while (queue.length) {
      const row = queue.shift()!;
      for (const e of byRow.get(row)!) {
        if (rowPair.get(row) === e) continue;
        const cost = rowCost.get(row)! + e.cost;
        if (cost >= (entryCost.get(e.entry) ?? Infinity)) continue;
        entryCost.set(e.entry, cost);
        reachedBy.set(e.entry, e);
        const held = entryPair.get(e.entry);
        if (!held) continue;
        const freed = cost - held.cost;
        if (freed < (rowCost.get(held.row) ?? Infinity)) {
          rowCost.set(held.row, freed);
          queue.push(held.row);
        }
      }
    }
    let end: number | undefined;
    for (const [entry, cost] of entryCost) if (!entryPair.has(entry) && (end === undefined || cost < entryCost.get(end)!)) end = entry;
    if (end === undefined) break;
    // Walk the path backwards, handing each line on it the next entry.
    let entry: number | undefined = end;
    while (entry !== undefined) {
      const e: Edge = reachedBy.get(entry)!;
      const before = rowPair.get(e.row);
      rowPair.set(e.row, e);
      entryPair.set(e.entry, e);
      entry = before?.entry;
    }
  }
  return new Map([...rowPair].map(([row, e]) => [row, e.entry]));
}

type Pair = { entry: ExistingTx; days: number; by: Match["by"]; cost: number; named: boolean };
type Sum = { entry: ExistingTx; parts: number[]; days: number; named: boolean; samePayee: boolean };

/**
 * Match statement lines to book entries. `keys` are the lines' fingerprints and `skip` the positions that need no entry
 * (card holds that cancel out). The answer is by position in `rows`.
 */
export function matchRows(rows: readonly StatementRow[], keys: readonly string[], skip: ReadonlySet<number>, ctx: MatchContext): Map<number, Match> {
  const out = new Map<number, Match>();
  const used = new Set<number>(); // an entry stands for one line, or for one set of lines that add up to it

  // 1. The same line, imported before. All of these come first, so no look-alike line can take the entry meanwhile.
  rows.forEach((row, i) => {
    const entry = ctx.existing.find((e) => e.importKey === keys[i] && !used.has(e.id));
    if (!entry) return;
    used.add(entry.id);
    out.set(i, { kind: "imported", entryId: entry.id, days: dayDiff(entry.date, row.date), by: "posted" });
  });
  const known = new Set(ctx.existing.map((e) => e.importKey).filter(Boolean));
  const open = (i: number) => !out.has(i) && !skip.has(i) && !known.has(keys[i]);

  /** Money moving the same way on this account as the line. */
  const sameWay = (e: ExistingTx, moneyOut: boolean) =>
    moneyOut
      ? e.accountId === ctx.accountId && e.type !== "income"
      : e.type === "income"
        ? e.accountId === ctx.accountId
        : e.type === "transfer" && e.toAccountId === ctx.accountId;

  /** How far the entry's date is from the line's, using the card's date too for an entry typed by hand. */
  const distance = (e: ExistingTx, row: StatementRow): { days: number; by: Match["by"] } => {
    const posted = dayDiff(e.date, row.date);
    const card = e.importKey === null ? cardDate(row.description, row.date) : null;
    const fromCard = card === null ? Infinity : dayDiff(e.date, card);
    return fromCard < posted ? { days: fromCard, by: "card" } : { days: posted, by: "posted" };
  };

  // Every way ONE line could be ONE entry.
  const pairs: (Pair[] | undefined)[] = rows.map((row, i) => {
    if (!open(i)) return undefined;
    const transferLike = ctx.transferLike(row);
    const list: Pair[] = [];
    for (const entry of ctx.existing) {
      if (used.has(entry.id) || entry.amount !== Math.abs(row.amount) || !sameWay(entry, row.amount < 0)) continue;
      const imported = entry.importKey !== null;
      // A transfer imported from the OTHER account's statement is mirrored here, but only a transfer-looking line is
      // its other half (a RM 50 QR payment is not, even when the amounts and dates happen to agree).
      if (imported && entry.type === "transfer" && !transferLike) continue;
      // An entry typed by hand can be a day or two off. One imported from a statement carries the bank's own posting
      // date, so it is the same line only on the same day: tomorrow's RM 8 lunch is not today's.
      const window = entry.type === "transfer" ? TRANSFER_DAYS : imported ? 0 : TYPED_DAYS;
      const { days, by } = distance(entry, row);
      if (days > (by === "card" ? CARD_DAYS : window)) continue;
      // A day apart costs more than anything else. A transfer you typed should go to a line that reads like one.
      const cost = days * 100 + (entry.type === "transfer" && !transferLike ? 250 : 0) + (entry.type !== "transfer" && transferLike ? 20 : 0);
      list.push({ entry, days, by, cost, named: sharesName(entry, row.description, ctx.bills) });
    }
    return list;
  });

  const claim = (i: number, p: Pair) => {
    used.add(p.entry.id);
    out.set(i, { kind: p.days === 0 ? "same-day" : "days-apart", entryId: p.entry.id, days: p.days, by: p.by });
  };

  const pairUp = (wanted: (p: Pair) => boolean, extra: (i: number) => number = () => 0) => {
    const edges: Edge[] = [];
    rows.forEach((_, i) => {
      if (!open(i)) return;
      for (const p of pairs[i] ?? []) if (!used.has(p.entry.id) && wanted(p)) edges.push({ row: i, entry: p.entry.id, cost: p.cost + extra(i) });
    });
    for (const [i, entryId] of bestPairs(edges)) claim(i, pairs[i]!.find((p) => p.entry.id === entryId)!);
  };

  /**
   * Sets of open lines of ONE day that add up to ONE entry typed by hand. Lines that merely add up prove little, so they
   * must also sit next to each other on the statement (paid one after another) or share a payee. Never an imported entry
   * (that was one bank line) and never a transfer.
   */
  const findSums = (): Sum[] => {
    const typed = ctx.existing.filter((e) => !used.has(e.id) && e.importKey === null && e.type !== "transfer" && e.accountId === ctx.accountId);
    const sets: number[][] = [];
    const sameDayWay = (a: number, b: number) => rows[a].date === rows[b].date && rows[a].amount < 0 === rows[b].amount < 0;
    // Neighbours on the statement.
    rows.forEach((_, start) => {
      for (let end = start; end < rows.length && end - start < MAX_PARTS; end++) {
        if (!open(end) || !sameDayWay(start, end)) break;
        if (end > start) sets.push(Array.from({ length: end - start + 1 }, (_, k) => start + k));
      }
    });
    // The same payee, wherever its lines sit that day.
    const payees = new Map<string, number[]>();
    rows.forEach((row, i) => {
      const payee = ctx.payeeOf(row.description);
      if (!open(i) || !payee) return;
      const k = `${row.date}|${row.amount < 0}|${payee}`;
      payees.set(k, [...(payees.get(k) ?? []), i]);
    });
    for (const list of payees.values()) {
      if (list.length > MAX_SAME_PAYEE) continue;
      const grow = (picked: number[], from: number) => {
        // A run of neighbours is already in the list.
        if (picked.length > 1 && picked[picked.length - 1] - picked[0] !== picked.length - 1) sets.push(picked);
        if (picked.length < MAX_PARTS) for (let k = from; k < list.length; k++) grow([...picked, list[k]], k + 1);
      };
      grow([], 0);
    }

    const byAmount = new Map<number, ExistingTx[]>();
    for (const e of typed) byAmount.set(e.amount, [...(byAmount.get(e.amount) ?? []), e]);

    const sums: Sum[] = [];
    for (const parts of sets) {
      const total = parts.reduce((s, i) => s + Math.abs(rows[i].amount), 0);
      for (const entry of byAmount.get(total) ?? []) {
        if (!sameWay(entry, rows[parts[0]].amount < 0)) continue;
        const days = Math.max(...parts.map((i) => distance(entry, rows[i]).days));
        const named = parts.every((i) => sharesName(entry, rows[i].description, ctx.bills));
        if (days > (named ? CARD_DAYS : 0)) continue;
        const payee = ctx.payeeOf(rows[parts[0]].description);
        sums.push({ entry, parts, days, named, samePayee: !!payee && parts.every((i) => ctx.payeeOf(rows[i].description) === payee) });
      }
    }
    return sums.sort(
      (a, b) => a.days - b.days || Number(b.samePayee) - Number(a.samePayee) || a.parts.length - b.parts.length || a.parts[0] - b.parts[0] || a.entry.id - b.entry.id,
    );
  };

  const claimSums = (sums: Sum[]) => {
    for (const s of sums) {
      if (used.has(s.entry.id) || !s.parts.every(open)) continue;
      used.add(s.entry.id);
      for (const i of s.parts) out.set(i, { kind: "adds-up", entryId: s.entry.id, ...distance(s.entry, rows[i]) });
    }
  };

  pairUp((p) => p.named); // 2
  claimSums(findSums().filter((s) => s.named)); // 3
  // 4. Between two lines that fit an entry equally well, take the one least needed to make up some other entry: a sum of
  // one payee's lines is better evidence than lines that merely sit together, and those than no sum at all.
  const needed = new Map<number, number>();
  for (const s of findSums()) for (const i of s.parts) needed.set(i, Math.max(needed.get(i) ?? 0, s.samePayee ? 2 : 1));
  pairUp(() => true, (i) => needed.get(i) ?? 0);
  claimSums(findSums()); // 5

  return out;
}
