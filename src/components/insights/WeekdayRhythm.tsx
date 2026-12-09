import { DuoIcon } from "@/components/DuoIcon";
import {
  cycleWeeks,
  earliestDate,
  isWeekendIndex,
  weekdayProfile,
  WEEKDAY_NAMES,
  type WeekdayProfile,
  type WeekShare,
} from "@/lib/analytics/weekday";
import type { FlowRow } from "@/lib/analytics/summary";
import { formatRMWhole, formatRMWholeBare } from "@/lib/money";

const TITLE = "When it leaks";
/** The tallest bar's height in px; the others are in proportion, so every bar starts at zero. */
const BAR_MAX_PX = 88;
/** A bar with money in it is never thinner than this, so it can still be seen. */
const BAR_MIN_PX = 3;
/** The weekend bars: diagonal stripes in the text colour over the card tint, so the weekend is a shape and not only a hue. */
const HATCH = {
  backgroundImage: "repeating-linear-gradient(135deg, var(--foreground) 0 1.5px, transparent 1.5px 5px)",
} as const;
/** Darkest (first week) to lightest, static strings so Tailwind sees them. */
const WEEK_SHADES = ["bg-accent-strong", "bg-accent-strong/70", "bg-accent-strong/50", "bg-accent-strong/30"];

const barHeight = (avg: number, scale: number) => (avg > 0 ? Math.max(BAR_MIN_PX, Math.round((avg / scale) * BAR_MAX_PX)) : 0);

/** What a screen reader hears for the bars: each day's figure, then the peak when it is called out. */
function barsLabel(p: WeekdayProfile): string {
  const days = WEEKDAY_NAMES.map((d, i) => `${d} ${formatRMWhole(p.avg[i])}`).join(", ");
  const peak = p.peakClear && p.ratio !== null ? ` ${WEEKDAY_NAMES[p.peak.index]} is ${p.ratio.toFixed(1)} times a normal day.` : "";
  return `Average everyday spend per day: ${days}. Saturday and Sunday are hatched.${peak}`;
}

function WeekStrip({ weeks, cycles, unit }: { weeks: WeekShare[]; cycles: number; unit: "cycle" | "month" }) {
  const noun = unit;
  const label = `Share of ${unit === "cycle" ? "a cycle" : "a month"}'s spending by week: ${weeks.map((w) => `week ${w.label.slice(1)}, days ${w.range}, ${w.share}%`).join("; ")}`;
  return (
    <div className="flex flex-col gap-1.5 border-t border-line pt-2.5">
      <h3 className="label">Share of {unit === "cycle" ? "the cycle" : "the month"}&apos;s spending, by week</h3>
      <div role="img" aria-label={label} className="flex h-5 gap-[3px]">
        {weeks.map((w, i) =>
          w.share > 0 ? <div key={w.label} className={`min-w-0 rounded ${WEEK_SHADES[i]}`} style={{ width: `${w.share}%` }} /> : null,
        )}
      </div>
      <ul className="grid grid-cols-4 gap-1" aria-hidden>
        {weeks.map((w, i) => (
          <li key={w.label} className="num flex items-center gap-1 text-[11.5px]">
            <span className={`size-2 shrink-0 rounded-sm ${WEEK_SHADES[i]}`} />
            {w.label} {w.share}%
          </li>
        ))}
      </ul>
      <p className="sub">
        {cycles === 1 ? `Your last complete ${noun}` : `Average of your last ${cycles} complete ${noun}s`}, counted from {unit === "cycle" ? "payday" : "the 1st"}.{" "}
        W4 runs to the end, so it is a few days longer. Bills are left out.
      </p>
    </div>
  );
}

/**
 * Insights, "When it leaks": seven pill bars (Monday to Sunday) of the average everyday spend per day over the last 60
 * days, the weekend hatched, the peak day in the stronger gold with a pill that says how many times a normal day it is
 * (only when it is clearly above the rest), and below them how a pay cycle's spending splits by cycle week. Server
 * component, plain HTML bars (no chart library). The numbers come from the pure `weekday.ts`, which reads the data the way
 * the "Weekends cost you Nx a weekday" finding does, so the two agree.
 *
 * Renders nothing when the weekday data is too thin (under 4 weeks of entries). The week strip is left out on its own
 * when there is no complete cycle with enough spending. Fine for one account: the page passes that account's rows.
 */
export function WeekdayRhythm({
  rows,
  keyedRows,
  today,
  excludeKeys,
  nowMonth,
  periods,
  unit,
  className = "",
}: {
  /** Real-dated rows (the page's `rows`; one account's when one is chosen). */
  rows: FlowRow[];
  /** The same rows re-keyed to pay cycles (the page's `periodRows`; the plain rows in calendar view). */
  keyedRows: FlowRow[];
  today: string;
  /** `weekdayExcludeKeys(rows, today, billNames)`: bills and regular payments, lower-cased. */
  excludeKeys: ReadonlySet<string>;
  /** `choice.nowMonth`: the period in progress; earlier ones are complete. */
  nowMonth: string;
  /** `choice.periods` (cycle view), to find where each cycle really starts; null in calendar view. */
  periods: { key: string; start: string }[] | null;
  unit: "cycle" | "month";
  className?: string;
}) {
  const profile = weekdayProfile(rows, { today, excludeKeys });
  if (!profile) return null;

  const weeks = cycleWeeks(keyedRows, {
    nowMonth,
    excludeKeys,
    dataStart: earliestDate(rows),
    startOf: periods ? (key) => periods.find((p) => p.key === key)?.start ?? `${key}-01` : undefined,
  });

  const peakName = WEEKDAY_NAMES[profile.peak.index];
  const callOut = profile.peakClear && profile.ratio !== null;

  return (
    <section className={`card flex flex-col gap-2.5 ${className}`} aria-label={TITLE}>
      <h2 className="h2">{TITLE}</h2>
      {callOut && (
        <p className="pill tag-warn w-fit">
          <DuoIcon name="trend-up" size={12} aria-hidden />
          {peakName}: {profile.ratio!.toFixed(1)}x a normal day
        </p>
      )}

      <div role="img" aria-label={barsLabel(profile)}>
        <div className="flex h-[132px] items-end gap-2 pt-2" aria-hidden>
          {WEEKDAY_NAMES.map((d, i) => {
            const weekend = profile.weekendHatched && isWeekendIndex(i);
            const peak = callOut && i === profile.peak.index;
            // Weekend: hatched over the tint with a gold edge (so it reads in Light too); the peak keeps its stronger fill under the stripes.
            const fill = peak ? "bg-accent-strong" : weekend ? "bg-card-subtle" : "bg-accent";
            return (
              <div key={d} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
                <span className={`num text-[11px] ${peak ? "font-black" : ""}`}>{formatRMWholeBare(profile.avg[i])}</span>
                <div
                  className={`w-full max-w-[30px] rounded-full ${fill} ${weekend && profile.avg[i] > 0 ? "border border-accent-strong" : ""}`}
                  style={{ height: barHeight(profile.avg[i], profile.scale), ...(weekend ? HATCH : {}) }}
                />
              </div>
            );
          })}
        </div>
        <div className="flex gap-2" aria-hidden>
          {WEEKDAY_NAMES.map((d, i) => (
            <span key={d} className={`flex-1 text-center text-[11.5px] ${callOut && i === profile.peak.index ? "font-extrabold" : "font-bold text-muted"}`}>
              {d}
            </span>
          ))}
        </div>
      </div>

      <p className="sub">
        Average RM a day, last {profile.windowDays} days. Hatched is the weekend. Bills and regular payments are left out.
      </p>

      {weeks && <WeekStrip weeks={weeks.weeks} cycles={weeks.cycles} unit={unit} />}
    </section>
  );
}
