import Link from "next/link";
import { RingGauge } from "@/components/insights/RingGauge";
import { DuoIcon, type DuoName } from "@/components/DuoIcon";
import type { HealthTile, HealthTone } from "@/lib/analytics/health";

// The state is a word AND a shape AND a colour. A neutral state (So far, No pay yet, Set your pay) is the word alone.
const PILL: Record<HealthTone, string> = {
  good: "pill tag-good",
  warn: "pill tag-warn",
  danger: "pill tag-danger",
  muted: "pill bg-card-subtle text-muted",
};
const SHAPE: Record<HealthTone, DuoName | null> = { good: "check", warn: "alert", danger: "trend-down", muted: null };

const TILE = "card flex min-w-0 flex-col items-center gap-1.5 text-center";

function Figure({ fig }: { fig: string }) {
  // "2.4 mo": the number big and the unit under it, so it fits inside the ring.
  const [main, unit] = fig.split(" ");
  if (!unit) return <>{fig}</>;
  return (
    <span className="flex flex-col items-center leading-none">
      <span>{main}</span>
      <span className="mt-0.5 text-[11px] font-extrabold text-muted">{unit}</span>
    </span>
  );
}

function Tile({ t }: { t: HealthTile }) {
  const shape = SHAPE[t.tone];
  const body = (
    <>
      <span className="flex items-center gap-1.5 self-start">
        <DuoIcon name={t.icon} size={16} aria-hidden />
        <span className="label !mb-0">{t.name}</span>
      </span>
      <RingGauge pct={t.pct} tick={t.tick} tone={t.tone} label={t.aria}>
        <Figure fig={t.fig} />
      </RingGauge>
      <span className={PILL[t.tone]}>
        {shape && <DuoIcon name={shape} size={14} strokeWidth={2.2} aria-hidden />}
        {t.state}
      </span>
      <span className="sub text-[11.5px]">{t.hint}</span>
    </>
  );
  if (!t.href) return <div className={TILE}>{body}</div>;
  return (
    <Link href={t.href} className={`${TILE} transition active:scale-[0.99]`}>
      {body}
    </Link>
  );
}

/**
 * Insights' health check: up to four ring tiles in a 2 x 2 grid (see `scorecard`). Each tile with an `href` is one link to the
 * entries or page behind it. Renders nothing when there are no tiles. For every account together only: the figures are the
 * whole book's, so the page leaves it out for one account.
 */
export function HealthCheck({ tiles }: { tiles: HealthTile[] }) {
  if (tiles.length === 0) return null;
  return (
    <section className="space-y-2.5" aria-labelledby="health-h">
      <h2 id="health-h" className="h2 px-0.5">
        Health check
      </h2>
      <div className="grid grid-cols-2 gap-2.5">
        {tiles.map((t) => (
          <Tile key={t.key} t={t} />
        ))}
      </div>
    </section>
  );
}
