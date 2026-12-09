import Link from "next/link";
import { RingGauge } from "@/components/insights/RingGauge";
import { TRUST_WINDOW_DAYS, type CashChip, type DaysChip, type SourcesChip, type TrustChip } from "@/lib/analytics/trust";

// Whole class names, written out, so Tailwind sees them. Colour lives in classes: var() does not work in SVG attributes.
const COLUMNS = { 1: "grid-cols-1", 2: "grid-cols-2", 3: "grid-cols-3" } as const;
// The pill may wrap inside its column ("Never counted" is wider than a third of a phone).
const PILL = {
  good: "pill tag-good max-w-full whitespace-normal text-center leading-tight",
  warn: "pill tag-warn max-w-full whitespace-normal text-center leading-tight",
} as const;

/** Every chip has a slot this tall for its picture, so the three figures sit on one line whatever the picture is. */
const VISUAL = "flex h-[72px] w-full items-center justify-center";
// Figures and labels keep a two-line height, so the row stays level when "100% imported" or "cash unaccounted" wraps.
const FIGURE = "num flex min-h-8 items-start justify-center text-[13px] font-extrabold leading-tight";
const LABEL = "sub min-h-[2.4em] text-[11.5px] leading-tight";
const CHIP = "flex min-w-0 flex-col items-center gap-1.5 text-center";

function Days({ c }: { c: DaysChip }) {
  return (
    <>
      <div className={VISUAL}>
        <RingGauge pct={c.fraction} tick={null} tone={c.tone} label={c.aria}>
          {c.figure}
        </RingGauge>
      </div>
      <span className={FIGURE}>{c.detail}</span>
      <span className={LABEL}>{c.label}</span>
    </>
  );
}

function Cash({ c }: { c: CashChip }) {
  return (
    <>
      <div className={VISUAL}>
        <span className={PILL[c.tone]}>{c.pill}</span>
      </div>
      <span className={`${FIGURE} ${c.missing ? "text-danger" : ""}`}>{c.figure}</span>
      <span className={LABEL}>{c.label}</span>
    </>
  );
}

function Sources({ c }: { c: SourcesChip }) {
  return (
    <>
      <div className={VISUAL}>
        {/* Imported in the accent, typed in the quiet fill. A share of 0 draws no segment, so a 100% bar is one colour. */}
        <div className="flex h-3 w-full overflow-hidden rounded-full bg-foreground/15 ring-1 ring-inset ring-foreground/25">
          {c.importedPct > 0 && <div className="h-full min-w-1 bg-accent-strong" style={{ width: `${c.importedPct}%` }} />}
        </div>
      </div>
      <span className={FIGURE}>{c.importedLabel}</span>
      <span className={LABEL}>{c.typedLabel}</span>
    </>
  );
}

function Chip({ c }: { c: TrustChip }) {
  const body = c.key === "days" ? <Days c={c} /> : c.key === "cash" ? <Cash c={c} /> : <Sources c={c} />;
  if (c.href === null) {
    return (
      <div role="img" aria-label={c.aria} className={CHIP}>
        {body}
      </div>
    );
  }
  // The label says the whole chip in words and starts with the visible text; what is drawn inside is hidden from a screen reader.
  return (
    <Link href={c.href} aria-label={c.aria} className={`${CHIP} min-h-11 rounded-[14px] transition active:scale-[0.99]`}>
      <div aria-hidden className="contents">
        {body}
      </div>
    </Link>
  );
}

/**
 * Insights' "Can I trust this?" footer: up to three chips (days logged as a ring, cash unaccounted under a tone pill, imported
 * against typed as a two-colour bar) in one row. Server-rendered, no chart library. The chips come from `trustChips`; a chip with
 * nothing to say is not in the list, and with none left this renders nothing. The sentence that explains the imported-vs-typed
 * bar sits under the row.
 */
export function TrustCheck({ chips, className = "" }: { chips: TrustChip[]; className?: string }) {
  if (chips.length === 0) return null;
  const sources = chips.find((c): c is SourcesChip => c.key === "sources");
  const columns = COLUMNS[Math.min(3, chips.length) as 1 | 2 | 3];
  return (
    <section className={`card space-y-3 ${className}`.trim()} aria-labelledby="trust-h">
      <h2 id="trust-h" className="h2">
        Can I trust this?
      </h2>
      <div className={`grid ${columns} gap-2`}>
        {chips.map((c) => (
          <Chip key={c.key} c={c} />
        ))}
      </div>
      {(sources || chips.some((c) => c.key === "cash")) && (
        <p className="sub leading-relaxed">
          Cash{sources ? " and the imported share" : ""} cover the last {TRUST_WINDOW_DAYS} days. {sources?.note}
        </p>
      )}
    </section>
  );
}
