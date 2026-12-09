import Link from "next/link";
import { DuoIcon } from "@/components/DuoIcon";
import { barPercent, KIND_ICON, rankInsights, SEVERITY_VISUAL, topLine, topShares } from "@/lib/analytics/insight-visual";
import { slugId, type headlineSavings, type Insight, type Severity } from "@/lib/analytics/leakage";
import { formatRMWhole } from "@/lib/money";

type Headline = ReturnType<typeof headlineSavings>;

/** The stacked bar's three slices fade from the strongest to the faintest, so the order reads without colour names. */
const SLICE_TONE = ["opacity-100", "opacity-65", "opacity-40"];
/** The first slice has a round left end, the last a round right end, the ones between are square-ish; a lone slice is a pill. */
const sliceShape = (k: number, n: number) =>
  n === 1 ? "rounded-[7px]" : k === 0 ? "rounded-l-[7px] rounded-r-[3px]" : k === n - 1 ? "rounded-l-[3px] rounded-r-[7px]" : "rounded-[3px]";

/** The severity's own shape: triangle = Heads up, circle = Worth a look, diamond = Good to know. */
function SeverityShape({ severity, size = 14, decorative = false }: { severity: Severity; size?: number; /** Next to its own word, so a screen reader does not say it twice. */ decorative?: boolean }) {
  const v = SEVERITY_VISUAL[severity];
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" {...(decorative ? { "aria-hidden": true } : { role: "img", "aria-label": v.label })} className="shrink-0">
      {v.shape === "triangle" && <path d="M12 3l10 18H2z" className={v.fill} />}
      {v.shape === "circle" && <circle cx="12" cy="12" r="8.5" className={v.fill} />}
      {v.shape === "diamond" && <path d="M12 3l9 9-9 9-9-9z" className={v.fill} />}
    </svg>
  );
}

function FixRow({ i, largest, counted, open }: { i: Insight; largest: number; counted: boolean; open: boolean }) {
  const saves = i.monthlySaving > 0;
  const sev = SEVERITY_VISUAL[i.severity];
  return (
    <details open={open} className="min-h-14">
      <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 py-2.5 [&::-webkit-details-marker]:hidden">
        <span className="disc">
          <DuoIcon name={KIND_ICON[i.kind]} size={20} aria-hidden />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span id={slugId("h", i.id)} className="line-clamp-2 text-[13.5px] font-extrabold leading-snug" title={i.title}>
            {i.title}
          </span>
          <span className="block h-1.5 rounded-[3px] bg-card-subtle" aria-hidden>
            {saves ? (
              <span className="block h-1.5 rounded-[3px] bg-accent-strong" style={{ width: `${barPercent(i.monthlySaving, largest)}%` }} />
            ) : (
              <span className="mt-0.5 block h-0.5 rounded-[1px] bg-muted" />
            )}
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1">
          <span className="num text-[13px]">{saves ? `${formatRMWhole(i.monthlySaving)}/mo` : "no figure"}</span>
          <span className="flex items-center gap-1.5">
            {counted && (
              <span role="img" aria-label="In the total above" className="text-good">
                <DuoIcon name="tick" size={14} strokeWidth={2.4} aria-hidden />
              </span>
            )}
            <SeverityShape severity={i.severity} />
          </span>
        </span>
      </summary>
      <div className="flex flex-col gap-2 pb-3 pl-[52px]">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={`pill ${sev.pill}`}>
            <SeverityShape severity={i.severity} size={12} decorative /> {sev.label}
          </span>
          {i.scope && <span className="pill bg-card-subtle text-muted">{i.scope}</span>}
        </div>
        <ul className="space-y-1 text-xs font-semibold leading-relaxed">
          {i.evidence.map((e, n) => (
            <li key={`${n}-${e}`} className="flex gap-2">
              <span aria-hidden className="mt-[7px] size-1 shrink-0 rounded-full bg-muted" />
              <span>{e}</span>
            </li>
          ))}
        </ul>
        <p className="text-xs font-bold leading-relaxed">{i.suggestion}</p>
        {i.href && (
          <Link href={i.href} className="inline-flex min-h-11 items-center gap-1 self-start whitespace-nowrap text-xs font-extrabold text-accent-strong underline underline-offset-2">
            See the entries <DuoIcon name="arrow" size={14} aria-hidden />
          </Link>
        )}
      </div>
    </details>
  );
}

/**
 * "What to fix first": the money at stake as one figure and one stacked bar, then the findings as rows that open
 * for their evidence. `insights` is every finding of the page; `headline` is `headlineSavings(insights)`.
 * `young` is the page's "fewer than 40 entries" check, which only changes the wording of the empty card.
 */
export function FixList({
  insights,
  headline,
  horizonYears,
  sp500ReturnPct,
  young,
}: {
  insights: Insight[];
  headline: Headline;
  horizonYears: number;
  sp500ReturnPct: number;
  young: boolean;
}) {
  const ranked = rankInsights(insights);
  const slices = topShares(headline.ids, insights);
  const counted = new Set(headline.ids);
  const largest = ranked.reduce((m, i) => Math.max(m, i.monthlySaving), 0);
  const hasMoney = insights.length > 0 && headline.monthly > 0;

  return (
    <section className="space-y-2.5" aria-labelledby="fix-first">
      <h2 id="fix-first" className="h2 px-0.5">
        What to fix first
      </h2>

      {hasMoney ? (
        <div className="card flex flex-col gap-2">
          <p className="label">Back in your pocket</p>
          <p className="flex items-baseline gap-1.5">
            <span className="num font-display text-[34px] font-black leading-none">{formatRMWhole(headline.monthly)}</span>
            <span className="text-[13px] font-bold">a month</span>
          </p>
          <div className="flex h-3.5 gap-[3px]" aria-hidden>
            {slices.map((s, k) => (
              <span key={s.id} className={`block bg-accent-strong ${SLICE_TONE[Math.min(k, 2)]} ${sliceShape(k, slices.length)}`} style={{ width: `${s.share * 100}%` }} />
            ))}
          </div>
          <p className="sub">{topLine(headline.count, insights.length, headline.annual)}</p>
          {headline.invested > 0 && (
            <p className="sub">
              Invested for {horizonYears} years at {sp500ReturnPct}%: about {formatRMWhole(headline.invested)}
            </p>
          )}
        </div>
      ) : insights.length > 0 ? (
        <div className="card">
          <p className="flex items-center gap-2 text-sm font-black">
            <DuoIcon name="info" size={18} className="text-muted" aria-hidden /> {insights.length} {insights.length === 1 ? "thing" : "things"} to know
          </p>
          <p className="sub mt-1 leading-relaxed">None of them has a saving we can put a number on. They are below.</p>
        </div>
      ) : (
        <div className="card">
          <p className="flex items-center gap-2 text-sm font-black">
            <DuoIcon name="check" size={18} className="text-good" aria-hidden /> No leaks found yet
          </p>
          <p className="sub mt-1 leading-relaxed">
            {young
              ? "Keep logging - patterns need a few weeks of entries, and trends need at least two months."
              : "Nothing stands out against your own history right now. Nice."}
          </p>
        </div>
      )}

      {ranked.length > 0 && (
        <div className="rows">
          {ranked.map((i, k) => (
            <FixRow key={i.id} i={i} largest={largest} counted={counted.has(i.id)} open={k === 0} />
          ))}
        </div>
      )}
    </section>
  );
}
