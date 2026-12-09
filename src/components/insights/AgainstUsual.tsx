import Link from "next/link";
import { initials } from "@/lib/initials";
import type { FlowRow } from "@/lib/analytics/summary";
import { categoryVsUsual, signedGap, usualBarLabel, usualBars, type UsualBar } from "@/lib/analytics/usual";

const TITLE = "Against your usual";

/**
 * Insights, "Against your usual": per category, this period's spending so far against what you usually spent by the
 * same day in the periods before. Bars grow from a zero line: to the right (danger, "+RM") when above usual, to the left
 * (good, "−RM") when below. Both sides share one scale, so a longer bar is more money. Each row links to that category's
 * entries for the period. Server component with plain HTML bars; the figures come from the pure `categoryVsUsual` /
 * `usualBars` (the same maths as the "category creep" finding).
 *
 * Renders nothing when there is too little to compare (before day 5, or fewer than two earlier periods with data, or
 * nothing that can be judged), rather than a chart that would mislead. It is supportable from one account's rows, so the
 * page shows it there too.
 */
export function AgainstUsual({
  rows,
  month,
  day,
  unit,
  categories,
  entries,
  className = "",
}: {
  /** The period's rows, re-keyed to periods, exactly what `detectLeaks` gets as `period.rows` (`periodRows`). */
  rows: FlowRow[];
  /** 'YYYY-MM': the period judged. */
  month: string;
  /** The day reached in it (`period.day`). */
  day: number;
  unit: "cycle" | "month";
  /** Each category's own colour (user data), from `listCategories`. */
  categories: { id: number; name: string; color: string }[];
  /** The entries of one category for this period (`period.entries`). */
  entries: (categoryId: number) => string;
  className?: string;
}) {
  const result = categoryVsUsual(rows, month, day);
  const { above, below } = usualBars(result);
  const bars: UsualBar[] = [...above, ...below];
  if (bars.length === 0) return null;

  const colourOf = (b: UsualBar) => categories.find((c) => (b.id !== null ? c.id === b.id : c.name === b.name))?.color;
  const n = result.baselines.length;
  const anyNew = bars.some((b) => b.isNew);

  return (
    <section className={`card flex flex-col gap-2.5 ${className}`} aria-labelledby="against-usual">
      <h2 id="against-usual" className="h2">
        {TITLE}
      </h2>

      {/* The two directions in words and shapes, lined up with the two halves of the track. */}
      <div className="flex justify-between gap-2 pl-[132px] pr-[72px] text-[11px] font-extrabold" aria-hidden>
        {/* Under 360 px the track is too narrow for "usual" as well: the arrows and the sub line carry the meaning. */}
        <span className="whitespace-nowrap text-good">
          ◀ Below<span className="hidden min-[360px]:inline"> usual</span>
        </span>
        <span className="whitespace-nowrap text-danger">
          Above<span className="hidden min-[360px]:inline"> usual</span> ▶
        </span>
      </div>

      <ul className="flex flex-col">
        {bars.map((b) => {
          const colour = colourOf(b);
          const w = Math.max(b.halfPct / 2, 1.5); // half the track, so 100% of the scale is 50% of the width; never a hairline
          const content = (
            <>
              <span
                className="grid size-7 shrink-0 place-items-center rounded-[9px] bg-card-subtle text-[11px] font-extrabold text-foreground"
                style={colour ? { backgroundColor: `${colour}26` } : undefined}
                aria-hidden
              >
                {initials(b.name)}
              </span>
              <span className="flex w-[88px] shrink-0 flex-col items-start gap-0.5" aria-hidden>
                <span className="w-full truncate text-[12.5px] font-extrabold leading-tight" title={b.name}>
                  {b.name}
                </span>
                {b.isNew && <span className="rounded-full bg-accent-soft px-1.5 text-[11px] font-extrabold leading-4 text-accent-strong">New</span>}
              </span>
              <span className="relative h-5 min-w-0 flex-1" aria-hidden>
                <span className="absolute inset-y-0 left-1/2 w-px bg-line" />
                <span
                  className={`absolute top-[3px] h-3.5 rounded-[7px] ${b.side === "above" ? "bg-danger" : "bg-good"}`}
                  style={{ left: `${b.side === "above" ? 50 : 50 - w}%`, width: `${w}%` }}
                />
              </span>
              <span className={`num w-16 shrink-0 text-right text-xs font-bold ${b.side === "above" ? "text-danger" : "text-good"}`} aria-hidden>
                {signedGap(b.delta)}
              </span>
            </>
          );
          const row = "flex min-h-11 items-center gap-2";
          return (
            <li key={b.name}>
              {b.id !== null ? (
                <Link href={entries(b.id)} aria-label={usualBarLabel(b, unit, result.day)} className={row}>
                  {content}
                </Link>
              ) : (
                <div role="img" aria-label={usualBarLabel(b, unit, result.day, false)} className={row}>
                  {content}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <p className="sub">
        By day {result.day} of the {unit}, against your last {n} {unit}s. Bars share one scale.
        {anyNew && " New: nothing was spent there before."}
      </p>
    </section>
  );
}
