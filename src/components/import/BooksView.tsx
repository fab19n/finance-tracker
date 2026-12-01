"use client";

import { AlertTriangle, Check } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import type { BookEntry } from "@/lib/import/api-types";
import { canUnpair, leftoverEntries, nearEntries, pairsOf, type CompareRow, type Pair } from "@/lib/import/compare";
import { dayLabel } from "@/lib/dates";
import { formatRM } from "@/lib/money";

const signed = (sen: number) => `${sen < 0 ? "−" : "+"}${formatRM(Math.abs(sen))}`;
const source = (e: BookEntry) => (e.typed ? "typed by you" : "from a bank import");
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** An entry in the books, as a link to it (a new tab, so the review stays as it is). */
function EntryLine({ entry }: { entry: BookEntry }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <span className="min-w-0">
        <Link href={`/transactions/${entry.id}`} target="_blank" rel="noopener" className="flex min-h-11 items-center break-words text-[13px] font-extrabold text-accent-strong underline">
          {entry.label}
          <span className="sr-only"> (opens in a new tab)</span>
        </Link>
        <span className="sub block !text-[11px]">
          {dayLabel(entry.date)} · {source(entry)}
        </span>
      </span>
      <span className="num shrink-0 pt-3 text-[13px] font-black">{signed(entry.amount)}</span>
    </div>
  );
}

/** How sure a pair is, in words (and a mark): colour alone never says it. */
function PairTag<T extends CompareRow>({ pair }: { pair: Pair<T> }) {
  if (pair.unsure) {
    return (
      <span className="pill tag-warn">
        <AlertTriangle size={12} aria-hidden /> {pair.rows.length} lines add up to 1 entry
      </span>
    );
  }
  if (pair.kind === "days-apart") {
    return <span className="pill tag-info">{count(pair.days, "day")} apart{pair.by === "card" ? ", from the card date" : ""}</span>;
  }
  return (
    <span className="pill tag-good">
      <Check size={12} strokeWidth={3} aria-hidden />
      {pair.kind === "adds-up" ? `Checked: ${pair.rows.length} lines, 1 entry` : pair.kind === "imported" ? "Imported before" : pair.by === "card" ? "Same day the card was used" : "Same day"}
    </span>
  );
}

type Actions = { onSame: (entryId: number) => void; onNotSame: (entryId: number) => void };

function PairCard<T extends CompareRow>({ pair, onSame, onNotSame }: { pair: Pair<T> } & Actions) {
  const total = pair.rows.reduce((s, r) => s + r.amount, 0);
  const what = `${pair.entry.label}, ${signed(pair.entry.amount)}`;
  return (
    <li className="card space-y-2.5 !p-3">
      <PairTag pair={pair} />
      <div className="grid gap-2.5 md:grid-cols-2">
        <div className="min-w-0 space-y-1.5">
          <p className="label !mb-0">On the statement</p>
          <ul className="space-y-1.5">
            {pair.rows.map((r) => (
              <li key={r.key} className="flex items-start justify-between gap-3">
                <span className="min-w-0">
                  <span className="block break-words text-[13px] font-extrabold">{r.item}</span>
                  <span className="sub block break-words !text-[11px]">
                    {dayLabel(r.date)} · {r.description}
                  </span>
                </span>
                <span className="num shrink-0 text-[13px] font-black">{signed(r.amount)}</span>
              </li>
            ))}
          </ul>
          {pair.rows.length > 1 && (
            <p className="flex justify-between gap-3 border-t border-line pt-1.5 text-[13px] font-black">
              <span>Together</span>
              <span className="num">{signed(total)}</span>
            </p>
          )}
        </div>
        <div className="min-w-0 rounded-2xl bg-card-subtle p-3">
          <p className="label !mb-0">In your books</p>
          <EntryLine entry={pair.entry} />
        </div>
      </div>
      {(pair.unsure || pair.rows.some((r) => canUnpair(r.proposal))) && (
        <div className="flex flex-wrap gap-2">
          {pair.unsure && (
            <button type="button" className="btn-primary" aria-label={`Same payment: ${what}`} onClick={() => onSame(pair.entry.id)}>
              <Check size={14} strokeWidth={3} aria-hidden /> Same payment
            </button>
          )}
          {pair.rows.some((r) => canUnpair(r.proposal)) && (
            <button type="button" className="btn" aria-label={`Not the same as ${what}: import ${count(pair.rows.length, "line")}`} onClick={() => onNotSame(pair.entry.id)}>
              Not the same: import {pair.rows.length === 1 ? "it" : "them"}
            </button>
          )}
        </div>
      )}
    </li>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="space-y-2" aria-label={title}>
      <h2 className="h2">{title}</h2>
      {hint && <p className="sub !text-xs leading-snug">{hint}</p>}
      {children}
    </section>
  );
}

type Props<T> = Actions & {
  rows: T[];
  books: BookEntry[];
  /** The review screen's own line (its editor), with something extra under it. */
  renderLine: (r: T, extra?: ReactNode) => ReactNode;
  onSkip: (key: string) => void;
  onRestore: (entryId: number) => void;
  /** How many of the unmatched lines to draw (a first import can have hundreds). */
  shown: number;
  onMore: () => void;
};

/**
 * The statement beside your books, in the order you'd decide things: pairs to check, close ones, lines with no entry,
 * entries with no line, and last the ones there is nothing to ask about.
 */
export function BooksView<T extends CompareRow>({ rows, books, renderLine, onSame, onNotSame, onSkip, onRestore, shown, onMore }: Props<T>) {
  const [settledOpen, setSettledOpen] = useState(false);
  const pairs = pairsOf(rows, books);
  const sums = pairs.filter((p) => p.kind === "adds-up").sort((a, b) => Number(b.unsure) - Number(a.unsure));
  const close = pairs.filter((p) => p.kind === "days-apart");
  const settled = pairs.filter((p) => p.kind === "same-day" || p.kind === "imported");
  const unmatched = rows.filter((r) => !r.proposal.match && r.proposal.source !== "hold");
  const leftover = leftoverEntries(books, rows);
  const holds = rows.filter((r) => r.proposal.source === "hold").length;
  const importing = unmatched.filter((r) => r.kind !== "skip").length;
  const card = (p: Pair<T>) => <PairCard key={p.entry.id} pair={p} onSame={onSame} onNotSame={onNotSame} />;

  const under = (r: T): ReactNode => {
    const near = nearEntries(r, leftover);
    const was = r.paired?.match?.entryId;
    if (!near.length && was === undefined) return null;
    return (
      <div className="space-y-2 pb-3">
        {was !== undefined && (
          <button type="button" className="btn" onClick={() => onRestore(was)}>
            It is the same payment: skip again
          </button>
        )}
        {near.length > 0 && (
          <div className="rounded-2xl bg-card-subtle p-3">
            <p className="flex items-center gap-1.5 text-[11px] font-black">
              <AlertTriangle size={12} className="shrink-0 text-warn" aria-hidden /> Close to this, in your books with no line:
            </p>
            {near.map((e) => (
              <EntryLine key={e.id} entry={e} />
            ))}
            {r.kind !== "skip" && (
              <button type="button" className="btn mt-1.5" aria-label={`Already in your books: skip ${r.item}, ${signed(r.amount)}`} onClick={() => onSkip(r.key)}>
                Already in: skip this line
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {sums.length > 0 && (
        <Section
          title={sums.some((p) => p.unsure) ? `Check these (${sums.filter((p) => p.unsure).length} left)` : `Added up, all checked (${sums.length})`}
          hint="Several lines add up to one entry in your books. They start as skipped: say whether each really is the same payment."
        >
          <ul className="space-y-2">{sums.map(card)}</ul>
        </Section>
      )}

      {close.length > 0 && (
        <Section title={`Close: the dates differ (${close.length})`} hint="The same amount, a few days apart. Skipped unless you say otherwise.">
          <ul className="space-y-2">{close.map(card)}</ul>
        </Section>
      )}

      <Section title={`On the statement, with no entry (${unmatched.length})`} hint={unmatched.length ? `${count(importing, "line")} will be imported.` : undefined}>
        {unmatched.length === 0 ? (
          <p className="card flex items-center gap-2 text-[13px] font-bold">
            <Check size={14} strokeWidth={3} className="shrink-0 text-good" aria-hidden /> Every line on the statement is already in your books.
          </p>
        ) : (
          <ul className="rows">{unmatched.slice(0, shown).map((r) => renderLine(r, under(r)))}</ul>
        )}
        {unmatched.length > shown && (
          <button type="button" className="btn w-full" onClick={onMore}>
            Show more lines
          </button>
        )}
      </Section>

      <Section
        title={`In your books, with no line (${leftover.length})`}
        hint={leftover.length ? "Dated within this statement and counted in your balance, but no line stands for them: entered twice, a different amount, or paid from another account." : undefined}
      >
        {leftover.length === 0 ? (
          <p className="card flex items-center gap-2 text-[13px] font-bold">
            <Check size={14} strokeWidth={3} className="shrink-0 text-good" aria-hidden /> Every entry for these dates has a line.
          </p>
        ) : (
          <ul className="rows">
            {leftover.map((e) => (
              <li key={e.id} className="py-1.5">
                <EntryLine entry={e} />
              </li>
            ))}
          </ul>
        )}
      </Section>

      {(settled.length > 0 || holds > 0) && (
        <details className="space-y-2" onToggle={(e) => setSettledOpen(e.currentTarget.open)}>
          <summary className="card flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 text-[13px] font-black [&::-webkit-details-marker]:hidden">
            <span>
              Nothing to ask about ({settled.length} matched{holds > 0 ? `, ${holds} that cancel out` : ""})
            </span>
            <span className="shrink-0 text-xs font-extrabold text-accent-strong">{settledOpen ? "Hide" : "Show"}</span>
          </summary>
          {/* Drawn only when open: on a long statement this is most of the lines. */}
          {settledOpen && (
            <>
              {holds > 0 && <p className="sub !text-xs">{count(holds, "line")} cancel out (card holds and reversed transfers). See them under By line, Skipped.</p>}
              <ul className="space-y-2">{settled.map(card)}</ul>
            </>
          )}
        </details>
      )}
    </div>
  );
}
