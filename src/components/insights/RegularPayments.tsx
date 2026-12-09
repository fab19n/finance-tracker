import Link from "next/link";
import { DuoIcon } from "@/components/DuoIcon";
import { paymentsShare, type PaymentRow } from "@/lib/analytics/commitments";
import type { Recurring } from "@/lib/analytics/recurring";
import { formatRM, formatRMWhole } from "@/lib/money";
import { qs } from "@/lib/queries/filters";

const CADENCE: Record<Recurring["cadence"], string> = { monthly: "month", weekly: "week", yearly: "year" };

/** Darkest to lightest, one per bar segment (static strings so Tailwind sees them). */
const SHADES = ["bg-foreground/90", "bg-foreground/70", "bg-foreground/55", "bg-foreground/40", "bg-foreground/30"];
const FOLDED_SHADE = "bg-foreground/15";

function cadenceText(r: PaymentRow): string {
  const base = `Every ${CADENCE[r.cadence]}`;
  if (r.cadence === "yearly") return `${base} · ${formatRM(r.amount)}`;
  if (r.cadence === "weekly") return `${base} · ${formatRM(r.annualCost)} a year`;
  return base;
}

/** One regular payment. "Add as bill" opens the bills page with the name and amount in the address; one that already matches a bill says so instead. */
function PaymentLine({ r }: { r: PaymentRow }) {
  return (
    <li className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <p className="min-w-0 truncate text-[13px] font-extrabold">{r.item}</p>
        <p className="num shrink-0 text-[13px] font-black">
          {formatRM(r.monthly)}
          <span className="text-[11px] font-bold text-muted">/mo</span>
        </p>
      </div>
      <div className="h-1.5 rounded-[3px] bg-card-subtle" aria-hidden>
        <div className="h-1.5 rounded-[3px] bg-foreground/75" style={{ width: `${r.barPct}%` }} />
      </div>
      <div className="flex min-h-5 flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-[11.5px] font-bold text-muted">{cadenceText(r)}</span>
        {r.rise && (
          <span className="pill tag-warn">
            <DuoIcon name="trend-up" size={12} aria-hidden />
            <span className="sr-only">Price up </span>
            {r.risePct}%
          </span>
        )}
        {r.isBill ? (
          <span className="pill bg-card-subtle text-muted">
            <DuoIcon name="tick" size={12} aria-hidden /> Already a bill
          </span>
        ) : (
          <Link
            href={`/plan/bills${qs({ name: r.item, amount: (r.amount / 100).toFixed(2) })}`}
            className="inline-flex min-h-11 items-center text-xs font-extrabold text-accent-strong underline underline-offset-2"
            aria-label={`Add ${r.item} as a bill`}
          >
            Add as bill
          </Link>
        )}
      </div>
    </li>
  );
}

/**
 * Regular payments (Insights): what repeats on a schedule, how much of the pay it already takes, and the ranked list.
 * `recurring` is the detector's output (stopped ones are ignored here too); `pay` is the period's pay, or the expected
 * pay before it lands, or null. `showShare` is false in the one-account view: pay does not land in every account, so
 * the percentage and the stacked bar step aside and the list stays. Renders nothing without regular payments.
 */
export function RegularPayments({
  recurring,
  pay,
  isBill,
  showShare,
  period = "cycle",
}: {
  recurring: Recurring[];
  pay: number | null;
  isBill: (item: string) => boolean;
  showShare: boolean;
  period?: "cycle" | "month";
}) {
  const s = paymentsShare(recurring, pay, { isBill });
  if (s.rows.length === 0) return null;

  const shown = s.rows.length - s.rest.count;
  const share = showShare && s.sharePct !== null ? s.sharePct : null;
  const barLabel = `Regular payments, ${share ?? ""}${share !== null ? " percent of pay" : ""}. Split by size, as a percent of ${formatRM(s.totalMonthly)} a month: ${s.segments
    .map((g) => `${g.item} ${Math.round(g.pct)}`)
    .join(", ")}.`;

  return (
    <section className="card flex flex-col gap-2.5" aria-labelledby="recurring">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 id="recurring" className="h2">
          Regular payments
        </h2>
        <span className="pill num bg-accent-soft text-accent-strong">{formatRM(s.totalMonthly)}/month</span>
      </div>

      {share !== null ? (
        <p className="flex flex-wrap items-baseline gap-x-1.5">
          <span className="figure num text-[28px] font-black leading-none">{share}%</span>
          <span className="sub text-foreground">of this {period}&apos;s pay is already spoken for</span>
        </p>
      ) : (
        <p className="flex flex-wrap items-baseline gap-x-1.5">
          <span className="figure num text-[28px] font-black leading-none">{formatRMWhole(s.totalMonthly)}</span>
          <span className="sub text-foreground">a month goes to regular payments</span>
        </p>
      )}

      {share !== null && (
        <div className="flex h-[22px] gap-0.5" role="img" aria-label={barLabel}>
          {s.segments.map((g, i) => (
            <div
              key={`${i}-${g.item}`}
              className={`min-w-0.5 rounded ${g.folded ? FOLDED_SHADE : SHADES[i] ?? FOLDED_SHADE}`}
              style={{ width: `${g.pct}%` }}
            />
          ))}
        </div>
      )}

      <ul className="mt-0.5 space-y-3">
        {s.rows.slice(0, shown).map((r) => (
          <PaymentLine key={r.item} r={r} />
        ))}
      </ul>

      {s.rest.count > 0 && (
        <details className="group border-t border-line pt-1">
          <summary className="flex min-h-11 cursor-pointer items-center gap-1 text-[12.5px] font-extrabold text-accent-strong">
            <DuoIcon
              name="chevron-right"
              size={14}
              aria-hidden
              className="shrink-0 transition-transform group-open:rotate-90"
            />
            {s.rest.count} more, {formatRM(s.rest.monthly)}/mo
          </summary>
          <ul className="mt-2 space-y-3">
            {s.rows.slice(shown).map((r) => (
              <PaymentLine key={r.item} r={r} />
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
