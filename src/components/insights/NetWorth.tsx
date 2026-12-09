import Link from "next/link";
import { DuoIcon } from "@/components/DuoIcon";
import { heroSizeClass } from "@/lib/analytics/dashboard-text";
import { MIN_POINTS, netWorthChanges, netWorthShape, SHAPE, type NetWorthChange, type NetWorthSeries } from "@/lib/analytics/net-worth";
import { shortMonthLabel } from "@/lib/dates";
import { formatRMWhole } from "@/lib/money";

const TITLE = "Net worth";
const EYEBROW = "text-[11px] font-bold uppercase tracking-[0.1em]";
const SHARED_HREF = "/plan/shared";

// Whole class names, written out, so Tailwind sees them. Colour lives in classes: var() does not work in SVG attributes.
const COLUMNS = { 1: "grid-cols-1", 2: "grid-cols-2", 3: "grid-cols-3" } as const;

/** What a screen reader hears for the strip: the span, and where each part started and ended. */
function stripLabel(series: NetWorthSeries): string {
  const { points } = series;
  const a = points[0];
  const b = points[points.length - 1];
  const parts = [
    `Net worth over ${points.length} months, ${shortMonthLabel(a.month)} to ${shortMonthLabel(b.month)}: ${formatRMWhole(a.total)} to ${formatRMWhole(b.total)}`,
    `bank, cash and e-wallet ${formatRMWhole(a.cash)} to ${formatRMWhole(b.cash)}`,
  ];
  if (points.some((p) => p.investments !== 0)) parts.push(`investments ${formatRMWhole(a.investments)} to ${formatRMWhole(b.investments)}`);
  return parts.join("; ");
}

function Change({ c }: { c: NetWorthChange }) {
  const word = c.direction === "up" ? "Up" : c.direction === "down" ? "Down" : "No change";
  const pill = c.direction === "up" ? "pill tag-good" : c.direction === "down" ? "pill tag-danger" : "pill bg-card-subtle text-muted";
  return (
    <li className="flex min-w-0 flex-col items-start gap-1 rounded-[14px] bg-card-subtle px-2.5 py-2">
      <span className={pill}>
        {c.direction !== "flat" && <DuoIcon name={c.direction === "up" ? "trend-up" : "trend-down"} size={14} strokeWidth={2.2} aria-hidden />}
        {word}
      </span>
      {c.direction !== "flat" && <span className="num text-[13px] font-extrabold">{formatRMWhole(Math.abs(c.change))}</span>}
      <span className="text-[11px] font-bold leading-tight text-muted">vs {c.label}</span>
    </li>
  );
}

/**
 * Insights, "Net worth: what you hold": a coin-rim hero with the figure Home shows, how it changed against 1, 3 and 6
 * months ago, and a strip of the last months: bank, cash and e-wallet balances at the bottom with investments (as last
 * valued: a flat run, then a step each time the value is updated) stacked on top. The scale starts at RM 0. There are no
 * debts here, so it is what you HOLD. Money others owe you is a separate quiet link and never added in. Server component;
 * the figures come from the pure `netWorthSeries` / `netWorthChanges` / `netWorthShape`.
 *
 * Shows a one-line note with fewer than two months of history, and nothing with no history at all. The page does not render
 * it for one account (net worth is the whole book).
 */
export function NetWorth({ series, owedToYou = 0, className = "" }: { series: NetWorthSeries; owedToYou?: number; className?: string }) {
  const { points } = series;
  if (points.length === 0) return null;

  if (points.length < MIN_POINTS) {
    return (
      <section className={`card ${className}`} aria-label={TITLE}>
        <h2 className="h2">{TITLE}</h2>
        <p className="sub mt-1">Your net worth over time shows here from your second month of entries.</p>
      </section>
    );
  }

  const now = points[points.length - 1];
  const first = points[0];
  const shape = netWorthShape(points)!;
  const changes = netWorthChanges(points);
  const figure = formatRMWhole(now.total);

  return (
    <section className={`hero flex flex-col gap-2.5 ${className}`} aria-label={TITLE}>
      <h2 className={EYEBROW}>Net worth · what you hold</h2>
      <p className={`num break-words font-black leading-none tracking-[-0.03em] ${heroSizeClass(figure)}`}>{figure}</p>

      {changes.length > 0 && (
        <ul className={`grid gap-1.5 ${COLUMNS[changes.length as 1 | 2 | 3]}`} aria-label="Change in net worth">
          {changes.map((c) => (
            <Change key={c.months} c={c} />
          ))}
        </ul>
      )}

      <div className="relative">
        {/* The value pill is HTML, not SVG text: an SVG scales with the card and would put the text under 11 px. */}
        <span className="num absolute right-0 top-0 flex h-[22px] items-center rounded-full bg-foreground px-2.5 text-[11px] font-extrabold text-background" aria-hidden>
          {figure}
        </span>
        <svg viewBox={`0 0 ${SHAPE.width} ${SHAPE.height}`} className="block h-auto w-full" role="img" aria-label={stripLabel(series)}>
          <path d={shape.cashArea} className="fill-foreground/15" />
          {shape.hasInvestments && <path d={shape.investArea} className="fill-accent/45" />}
          <path d={shape.cashLine} fill="none" strokeWidth={1.5} strokeLinejoin="round" className="stroke-foreground" />
          {shape.hasInvestments && <path d={shape.totalLine} fill="none" strokeWidth={2} strokeLinejoin="round" className="stroke-accent-strong" />}
          <circle cx={shape.end.x} cy={shape.end.y} r={10} className="viz-halo" />
          <circle cx={shape.end.x} cy={shape.end.y} r={4.5} className="viz-dot" />
        </svg>
      </div>
      <div className="flex justify-between text-[11px] font-bold text-muted" aria-hidden>
        <span>{shortMonthLabel(first.month)}</span>
        <span>{shortMonthLabel(now.month)}</span>
      </div>

      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs font-bold">
        <li className="flex items-center gap-1.5">
          <span aria-hidden className="size-2.5 shrink-0 rounded-[3px] border border-foreground bg-foreground/15" />
          Bank, cash and e-wallet <span className="num">{formatRMWhole(now.cash)}</span>
        </li>
        {shape.hasInvestments && (
          <li className="flex items-center gap-1.5">
            <span aria-hidden className="size-2.5 shrink-0 rounded-[3px] border border-accent-strong bg-accent/45" />
            Investments, as last valued <span className="num">{formatRMWhole(now.investments)}</span>
          </li>
        )}
      </ul>
      {series.undatedOpenings && <p className="text-[11px] font-bold text-muted">The curve starts at your first entry; opening balances count from then.</p>}

      {owedToYou > 0 && (
        <Link href={SHARED_HREF} className="-mb-1.5 flex min-h-11 items-center justify-between gap-2 border-t border-line pt-1.5 text-xs font-bold">
          <span>Owed to you, not counted above</span>
          <span className="pill bg-card-subtle">
            <span className="num">{formatRMWhole(owedToYou)}</span>
            <DuoIcon name="chevron-right" size={14} strokeWidth={2.2} aria-hidden />
          </span>
        </Link>
      )}
    </section>
  );
}
