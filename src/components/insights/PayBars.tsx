import Link from "next/link";
import type { ReactNode } from "react";
import { cycleBars, segmentWidth, type PayBar } from "@/lib/analytics/cycle-bars";
import type { CycleFlow } from "@/lib/plan/savings-flow";
import { formatRM } from "@/lib/money";
import { qs } from "@/lib/queries/filters";

const TITLE = "Where each pay went";
/** The "from savings" piece: diagonal stripes in the text colour (a shape, so it never relies on colour alone). */
const HATCH = {
  backgroundImage: "repeating-linear-gradient(135deg, var(--foreground) 0 1.5px, transparent 1.5px 5px)",
} as const;

/** What a screen reader hears for one bar: the figures, then the words at its end. */
function barLabel(b: PayBar): string {
  const s = b.segments;
  const parts = [`bills ${formatRM(s.bills)}`, `everyday ${formatRM(s.everyday)}`];
  if (s.fromSavings > 0) parts.push(`from savings ${formatRM(s.fromSavings)}`);
  if (s.over > 0) parts.push(`over by ${formatRM(s.over)}`);
  else if (!b.noPay) parts.push(`left over ${formatRM(s.leftOver)}`);
  const running = b.inProgress ? ", still running" : "";
  return `${b.label}: ${parts.join(", ")}, ${b.pctLabel}${running}. See the entries`;
}

function Piece({ sen, scale, className, hatched = false }: { sen: number; scale: number; className?: string; hatched?: boolean }) {
  if (sen <= 0) return null;
  // A card-coloured edge on the left of every piece, so neighbours are told apart by a line and not only by hue.
  return <div className={`h-full shrink-0 border-l-2 border-card first:border-l-0 ${className ?? ""}`} style={{ width: `${segmentWidth(sen, scale)}%`, ...(hatched ? HATCH : {}) }} />;
}

/**
 * Insights, "Where each pay went": one stacked bar per pay cycle (the one in progress first), each a link to that
 * cycle's entries in Activity. Bills, everyday spending, what was paid for with money drawn back from savings
 * (hatched, never counted as left over), what is left over and anything spent beyond the pay. The bars share one scale, so
 * a longer bar is more money. Server component; the figures come from the pure `cycleBars`.
 *
 * Shows nothing with fewer than two cycles to compare, except a quiet line pointing at Settings when the spending and
 * savings accounts are not chosen yet. The page does not render it for one account (pay lands in the whole book).
 */
export function PayBars({
  flows,
  expectedIncome,
  hasAccounts,
  className = "",
}: {
  /** `plan.flows`: newest first, the first is the cycle in progress. */
  flows: CycleFlow[];
  /** `settings.expectedIncome`, used for a cycle whose pay has not landed yet. */
  expectedIncome: number;
  /** Both the spending and the savings account are chosen (`!!plan.roles.spending && !!plan.roles.savings`). */
  hasAccounts: boolean;
  className?: string;
}) {
  const { bars, scale } = cycleBars(flows, { expectedIncome });

  if (bars.length < 2) {
    if (hasAccounts) return null;
    return (
      <section className={`card ${className}`} aria-label={TITLE}>
        <h2 className="h2">{TITLE}</h2>
        <p className="sub mt-1">Pick your spending and savings accounts, then each pay shows here.</p>
        <Link href="/settings?tab=accounts" className="mt-1 flex min-h-11 w-fit items-center text-xs font-extrabold text-accent-strong underline underline-offset-2">
          Set them in Settings
        </Link>
      </section>
    );
  }

  const showCurrent = bars.some((b) => b.inProgress);
  const showSavings = bars.some((b) => b.segments.fromSavings > 0);

  return (
    <section className={`card flex flex-col gap-2.5 ${className}`} aria-label={TITLE}>
      <h2 className="h2">{TITLE}</h2>
      <ul className="flex flex-col">
        {bars.map((b) => {
          const s = b.segments;
          return (
            <li key={b.key}>
              <Link
                href={`/transactions${qs({ month: "all", from: b.from, to: b.to })}`}
                aria-label={barLabel(b)}
                className="flex min-h-11 items-center gap-2"
              >
                <span className="num w-8 shrink-0 text-[12.5px] font-bold">{b.label}</span>
                <span className="relative flex h-6 min-w-0 flex-1 overflow-hidden rounded-full bg-card-subtle" aria-hidden>
                  <span className="relative flex h-full shrink-0 overflow-hidden rounded-full" style={{ width: `${segmentWidth(b.total, scale)}%` }}>
                    <Piece sen={s.bills} scale={b.total} className="bg-foreground" />
                    <Piece sen={s.everyday} scale={b.total} className="bg-accent" />
                    <Piece sen={s.fromSavings} scale={b.total} hatched />
                    <Piece sen={s.leftOver} scale={b.total} className="bg-good" />
                    <Piece sen={s.over} scale={b.total} className="bg-danger" />
                    {b.inProgress && <span className="pointer-events-none absolute inset-0 rounded-full ring-2 ring-inset ring-accent-strong" />}
                  </span>
                </span>
                <span className={`num w-[4.5rem] shrink-0 whitespace-nowrap text-right text-[12.5px] font-bold ${b.pctTone === "danger" ? "text-danger-fg" : ""}`}>{b.pctLabel}</span>
              </Link>
            </li>
          );
        })}
      </ul>
      <ul className="flex flex-wrap gap-x-3 gap-y-1 border-t border-line pt-2.5 text-[11px] font-bold">
        <LegendItem swatch={<span className="size-2.5 rounded-[3px] bg-foreground" />} label="Bills" />
        <LegendItem swatch={<span className="size-2.5 rounded-[3px] bg-accent" />} label="Everyday" />
        <LegendItem swatch={<span className="size-2.5 rounded-[3px] bg-good" />} label="Left over" />
        <LegendItem swatch={<span className="size-2.5 rounded-[3px] bg-card-subtle" style={HATCH} />} label="From savings" />
        {bars.some((b) => b.segments.over > 0) && <LegendItem swatch={<span className="size-2.5 rounded-[3px] bg-danger" />} label="Over" />}
      </ul>
      {(showCurrent || showSavings) && (
        <p className="sub">
          {showCurrent && `${bars.find((b) => b.inProgress)?.label} is still running, so its bar shows what is left so far.`}
          {showCurrent && showSavings && " "}
          {showSavings && "Hatched is spending covered by money taken back from savings."}
        </p>
      )}
    </section>
  );
}

function LegendItem({ swatch, label }: { swatch: ReactNode; label: string }) {
  return (
    <li className="flex items-center gap-1.5">
      <span aria-hidden className="flex">
        {swatch}
      </span>
      {label}
    </li>
  );
}
