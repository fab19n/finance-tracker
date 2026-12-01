/**
 * The statement beside your books, for the review screen: which lines stand for which entry, what is left over on each
 * side, and whether your choices leave the account where the bank says it is. Pure, so it is tested without a browser.
 */
import type { BookEntry, PreviewOk } from "./api-types";
import type { Match, Proposal, ProposalKind } from "./classify";
import { dayDiff } from "./match";

export type CompareRow = {
  key: string;
  date: string;
  /** The bank's own wording. */
  description: string;
  amount: number;
  kind: ProposalKind;
  categoryId: number | null;
  item: string;
  billId: number | null;
  shareId: number | null;
  transferAccountId: number | null;
  proposal: Proposal;
  remember: boolean;
  edited: boolean;
  confirmed: boolean;
  watch: boolean;
  /** Set when you said a pair is NOT the same payment: the match as it was, so you can change your mind. */
  paired?: Proposal | null;
};

export type Pair<T> = {
  entry: BookEntry;
  /** The statement lines that stand for the entry: one, or several that add up to it. */
  rows: T[];
  kind: Match["kind"];
  days: number;
  by: Match["by"];
  /** Added up from several lines, and you haven't said yes or no yet. */
  unsure: boolean;
};

/** The lines that still stand for an entry, grouped by that entry, in statement order. */
export function pairsOf<T extends CompareRow>(rows: readonly T[], books: readonly BookEntry[]): Pair<T>[] {
  const entries = new Map(books.map((e) => [e.id, e]));
  const out = new Map<number, Pair<T>>();
  for (const r of rows) {
    const m = r.proposal.match;
    const entry = m && entries.get(m.entryId);
    if (!m || !entry) continue;
    const pair = out.get(entry.id);
    if (!pair) out.set(entry.id, { entry, rows: [r], kind: m.kind, days: m.days, by: m.by, unsure: false });
    else {
      pair.rows.push(r);
      if (m.days > pair.days) Object.assign(pair, { days: m.days, by: m.by });
    }
  }
  for (const pair of out.values()) pair.unsure = pair.kind === "adds-up" && pair.rows.some((r) => !r.confirmed);
  return [...out.values()];
}

/** This account's entries dated within the statement that no line stands for: they are why a balance doesn't tie. */
export function leftoverEntries(books: readonly BookEntry[], rows: readonly CompareRow[]): BookEntry[] {
  const claimed = new Set(rows.flatMap((r) => (r.proposal.match ? [r.proposal.match.entryId] : [])));
  return books.filter((e) => e.inRange && !claimed.has(e.id));
}

const NEAR_DAYS = 7;
const NEAR_SEN = 100;

/**
 * Left-over entries that could be what a line with no match is: the same amount within a week, or an amount within RM 1
 * a day either side (a slip of the finger when typing). Only ever a hint; nothing is decided from it.
 */
export function nearEntries(row: Pick<CompareRow, "date" | "amount">, leftover: readonly BookEntry[]): BookEntry[] {
  const off = (e: BookEntry) => Math.abs(e.amount - row.amount);
  return leftover
    .filter((e) => e.amount < 0 === row.amount < 0)
    .filter((e) => (off(e) === 0 ? dayDiff(e.date, row.date) <= NEAR_DAYS : off(e) <= NEAR_SEN && dayDiff(e.date, row.date) <= 1))
    .sort((a, b) => off(a) - off(b) || dayDiff(a.date, row.date) - dayDiff(b.date, row.date))
    .slice(0, 3);
}

/** A pair you could be wrong about: an exact re-import can't be undone by choosing differently (it is never saved twice). */
export const canUnpair = (p: Proposal) => !!p.match && p.match.kind !== "imported" && !!p.asNew;

/**
 * "Not the same payment": every line that stood for the entry becomes what it would be if the entry weren't there. A sum
 * is all or nothing, so rejecting it releases all of its lines.
 */
export function unpair<T extends CompareRow>(rows: readonly T[], entryId: number): T[] {
  return rows.map((r) => {
    if (r.proposal.match?.entryId !== entryId || !canUnpair(r.proposal)) return r;
    const as = r.proposal.asNew!;
    return {
      ...r,
      kind: as.kind,
      categoryId: as.categoryId,
      item: as.item,
      billId: as.billId,
      shareId: as.shareId,
      transferAccountId: as.transferAccountId,
      proposal: as,
      paired: r.proposal,
      remember: false,
      edited: false,
      confirmed: false,
      watch: false,
    };
  });
}

/** "It was the same payment after all": put the lines back to skipped, and count them as checked. */
export function pairAgain<T extends CompareRow>(rows: readonly T[], entryId: number): T[] {
  return rows.map((r) => {
    const was = r.paired;
    if (!was || was.match?.entryId !== entryId) return r;
    return {
      ...r,
      kind: "skip" as const,
      categoryId: null,
      item: was.item,
      billId: null,
      shareId: null,
      transferAccountId: null,
      proposal: was,
      paired: null,
      remember: false,
      edited: false,
      confirmed: true,
      watch: false,
    };
  });
}

/** "Yes, the same payment": every line of the pair leaves "needs a look". */
export function confirmPair<T extends CompareRow>(rows: readonly T[], entryId: number): T[] {
  return rows.map((r) => (r.proposal.match?.entryId === entryId ? { ...r, confirmed: true } : r));
}

/**
 * Where the account will stand on the statement's last day if you import with these choices. A line imported before adds
 * nothing even if you switch it on (the save skips it). `openingChange` is what setting the starting balance adds.
 */
export function booksAfter(tally: NonNullable<PreviewOk["tally"]>, rows: readonly Pick<CompareRow, "kind" | "amount" | "proposal">[], openingChange = 0): number {
  return rows.reduce((sum, r) => sum + (r.kind === "skip" || r.proposal.match?.kind === "imported" ? 0 : r.amount), tally.books + openingChange);
}
