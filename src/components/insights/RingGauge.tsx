import type { ReactNode } from "react";
import type { HealthTone } from "@/lib/analytics/health";

const SIZE = 72;
const MID = SIZE / 2;
const RADIUS = 29;
const STROKE = 7;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

// Whole class names, written out, so Tailwind sees them. Colour lives in classes: var() does not work in SVG attributes.
const ARC: Record<HealthTone, string> = {
  good: "stroke-good",
  warn: "stroke-warn",
  danger: "stroke-danger",
  muted: "stroke-muted",
};

/** The stroke-dasharray that fills `pct` (0..1) of the ring; null when there is nothing to draw (a round cap would print a dot). */
export function ringDash(pct: number): string | null {
  const p = Math.min(1, Math.max(0, pct));
  if (!(p > 0)) return null;
  return `${(p * CIRCUMFERENCE).toFixed(1)} ${CIRCUMFERENCE.toFixed(1)}`;
}

/** The two ends of the target tick: a short radial line across the ring at `tick` (0..1 round from 12 o'clock, clockwise). */
export function tickLine(tick: number): { x1: number; y1: number; x2: number; y2: number } {
  const a = ((-90 + 360 * tick) * Math.PI) / 180;
  const at = (r: number, f: (n: number) => number) => Number((MID + r * f(a)).toFixed(1));
  const inner = RADIUS - STROKE / 2 - 2.5;
  const outer = RADIUS + STROKE / 2 + 2.5;
  return { x1: at(inner, Math.cos), y1: at(inner, Math.sin), x2: at(outer, Math.cos), y2: at(outer, Math.sin) };
}

/**
 * A ring gauge: a track, an arc filled to `pct`, and an optional tick for the target. Server-rendered SVG. `children` is the
 * figure printed in the middle. `label` is the sentence a screen reader gets, so the figure itself is hidden from it.
 */
export function RingGauge({ pct, tick, tone, label, children }: { pct: number; tick: number | null; tone: HealthTone; label: string; children: ReactNode }) {
  const dash = ringDash(pct);
  const t = tick === null ? null : tickLine(tick);
  return (
    <div className="relative size-[72px] shrink-0">
      <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} role="img" aria-label={label}>
        <circle cx={MID} cy={MID} r={RADIUS} fill="none" strokeWidth={STROKE} className="stroke-card-subtle" />
        {dash && (
          <circle
            cx={MID}
            cy={MID}
            r={RADIUS}
            fill="none"
            strokeWidth={STROKE}
            strokeLinecap="round"
            strokeDasharray={dash}
            transform={`rotate(-90 ${MID} ${MID})`}
            className={ARC[tone]}
          />
        )}
        {t && <line x1={t.x1} y1={t.y1} x2={t.x2} y2={t.y2} strokeWidth={2.2} strokeLinecap="round" className="stroke-foreground" />}
      </svg>
      <div aria-hidden className="num absolute inset-0 flex items-center justify-center text-[15px] font-black tracking-[-0.02em]">
        {children}
      </div>
    </div>
  );
}
