/**
 * Insights "Can I trust this?" footer: up to three small chips that say how far the numbers above them can be believed.
 * Pure: counts and figures in, plain chip view-models out. No database, no clock; the page passes everything in.
 *
 *  - Days logged: how many of the last 30 days (fewer for a young book) have an entry. Whole book only.
 *  - Cash unaccounted: the cash the counts found missing over 90 days, and when cash was last counted.
 *  - Imported vs typed: the share of the last 90 days' ENTRIES that came from a bank statement import (checked against the
 *    bank's balance) and the share that were typed by hand (only as good as the typing). Entries, never amounts.
 *
 * A chip with nothing true to say is left out, never shown as zeros. Every threshold is a named guide, not advice.
 */
import { shiftDays } from "@/lib/dates";
import { formatRM, formatRMWhole } from "@/lib/money";
import type { HealthTone } from "./health";

// ---- Guides --------------------------------------------------------------------------------------------------------------
/** The look-back for the cash chip and the imported-vs-typed chip, in days (the same 90 days `getCashStatus` sums over). */
export const TRUST_WINDOW_DAYS = 90;
/** Days logged: this share of the days or more is good (the Logging habit card's own 0.8). */
export const LOGGED_GOOD_SHARE = 0.8;
/** Days logged: from this share up to the one above is "watch"; under it is "low". */
export const LOGGED_WATCH_SHARE = 0.5;
/** Cash: a count older than this many days is stale (the Count your cash card says "time for another count" past 14). */
export const CASH_STALE_AFTER_DAYS = 14;
/** Imported vs typed: fewer entries than this in the window say nothing, so the chip is left out. */
export const MIN_SOURCE_ENTRIES = 10;

export const HABIT_HREF = "#habit";
export const CASH_HREF = "#cash";

/** First day of the 90-day window that ends on `today`, inclusive of both ends (what `getCashStatus` uses as `since`). */
export const trustWindowStart = (today: string): string => shiftDays(today, -(TRUST_WINDOW_DAYS - 1));

// ---- Types ---------------------------------------------------------------------------------------------------------------
export type TrustKey = "days" | "cash" | "sources";

export type DaysChip = {
  key: "days";
  tone: HealthTone;
  /** How much of the ring is filled, 0..1. */
  fraction: number;
  logged: number;
  window: number;
  /** Printed in the ring ("27"). */
  figure: string;
  /** Printed under it ("of 30"). */
  detail: string;
  /** "days logged". */
  label: string;
  /** The whole chip said in words; it starts with the visible text. */
  aria: string;
  href: string;
};

export type CashChip = {
  key: "cash";
  /** good, or warn when cash was never counted or the count is stale. */
  tone: "good" | "warn";
  /** The pill: "Today", "9 days ago", "Never counted". */
  pill: string;
  /** "RM 12". */
  figure: string;
  /** Money is missing: the figure takes the danger text colour (the label says it too). */
  missing: boolean;
  /** "cash unaccounted", or "nothing missing" when there is none. */
  label: string;
  aria: string;
  href: string;
};

export type SourcesChip = {
  key: "sources";
  imported: number;
  typed: number;
  /** Whole percents; they add up to 100. */
  importedPct: number;
  typedPct: number;
  /** "62% imported" and "38% typed". */
  importedLabel: string;
  typedLabel: string;
  /** The few words that explain what the split means. */
  note: string;
  aria: string;
  href: null;
};

export type TrustChip = DaysChip | CashChip | SourcesChip;

export type TrustInput = {
  /** Every account together, or one chosen account (`?account=ID`). The one-account view shows only what that account supports. */
  scope: "book" | "account";
  /**
   * Logging habit, whole book only: days of the last `trackedWindow` with an entry. The page's own `loggedDays` and
   * `trackedWindow` (30, or fewer for a young book; 1 and 0 when there are no entries at all, which leaves the chip out).
   */
  loggedDays: number;
  trackedWindow: number;
  cash: {
    /** The book has a cash account (`cash.accounts.length > 0`). */
    hasCashAccount: boolean;
    /** Sen missing in counts over 90 days (`cash.unaccounted90`, never negative). */
    unaccounted90: number;
    /** Days since the last count, or null when cash was never counted (the page's `daysSinceRecon`). */
    daysSinceCount: number | null;
    /** One-account view only: the chosen account is the book's ONLY cash account (the page's `cashView`). */
    isOnlyCashAccount: boolean;
  };
  /** Non-transfer entries of the last 90 days (for the chosen account in the one-account view). */
  sources: { imported: number; typed: number };
};

// ---- Days logged ---------------------------------------------------------------------------------------------------------
const DAYS_STATE: Record<"good" | "warn" | "danger", string> = { good: "On track", warn: "Watch", danger: "Low" };

/** The tone of a logging record: good at 80% of the days or more, watch from 50%, low below. */
export function loggedTone(logged: number, window: number): "good" | "warn" | "danger" {
  if (logged >= window * LOGGED_GOOD_SHARE) return "good";
  if (logged >= window * LOGGED_WATCH_SHARE) return "warn";
  return "danger";
}

function daysChip(input: TrustInput): DaysChip | null {
  if (input.scope !== "book") return null;
  const window = Math.floor(input.trackedWindow);
  if (!(window >= 1)) return null;
  const logged = Math.min(window, Math.max(0, Math.floor(input.loggedDays)));
  // The page gives a window of 1 and 0 logged days when there is no entry at all: nothing to judge.
  if (logged === 0 && window === 1) return null;
  const tone = loggedTone(logged, window);
  return {
    key: "days",
    tone,
    fraction: logged / window,
    logged,
    window,
    figure: String(logged),
    detail: `of ${window}`,
    label: "days logged",
    aria: `${logged} of ${window} days logged. ${DAYS_STATE[tone]}.`,
    href: HABIT_HREF,
  };
}

// ---- Cash ----------------------------------------------------------------------------------------------------------------
/** "Today", "1 day ago", "9 days ago", "Never counted". A date in the future reads as today. */
export function countedWords(daysSinceCount: number | null): string {
  if (daysSinceCount === null) return "Never counted";
  if (daysSinceCount <= 0) return "Today";
  return `${daysSinceCount} day${daysSinceCount === 1 ? "" : "s"} ago`;
}

/** The figure when there is no count to compare with (an en dash; the label says why). */
export const NO_FIGURE = "–";

/** Whole ringgit, except that a few sen must not read as "RM 0" next to the word "unaccounted". */
function cashFigure(sen: number): string {
  return sen > 0 && sen < 100 ? formatRM(sen) : formatRMWhole(sen);
}

function cashChip(input: TrustInput): CashChip | null {
  const c = input.cash;
  if (!c.hasCashAccount) return null;
  if (input.scope === "account" && !c.isOnlyCashAccount) return null;
  const sen = Math.max(0, Math.round(c.unaccounted90));
  const stale = c.daysSinceCount === null || c.daysSinceCount > CASH_STALE_AFTER_DAYS;
  const pill = countedWords(c.daysSinceCount);
  const counted = c.daysSinceCount === null ? "Cash never counted" : `Cash last counted ${pill.toLowerCase()}`;
  const advice = stale ? ", time for another count" : "";
  // "Unaccounted" is what counts in the window found missing: with no count inside it there is nothing to compare, and "RM 0,
  // nothing missing" would reassure about the one thing nobody checked.
  if (c.daysSinceCount === null || c.daysSinceCount > TRUST_WINDOW_DAYS - 1) {
    return {
      key: "cash",
      tone: "warn",
      pill,
      figure: NO_FIGURE,
      missing: false,
      label: "no recent count",
      aria: `${pill}. No cash count in the last ${TRUST_WINDOW_DAYS} days, so nothing to compare. ${counted}${advice}.`,
      href: CASH_HREF,
    };
  }
  const figure = cashFigure(sen);
  const label = sen === 0 ? "nothing missing" : "cash unaccounted";
  return {
    key: "cash",
    tone: stale ? "warn" : "good",
    pill,
    figure,
    missing: sen > 0,
    label,
    aria: `${pill}. ${figure} ${label} in the last ${TRUST_WINDOW_DAYS} days. ${counted}${advice}.`,
    href: CASH_HREF,
  };
}

// ---- Imported vs typed ---------------------------------------------------------------------------------------------------
export const SOURCES_NOTE = "Imported lines are checked against the bank's balance; typed ones are only as good as the typing.";

/** Imported as a whole percent; typed is the rest, so the two always add up to 100. Null when there are no entries. */
export function sourceShares(imported: number, typed: number): { importedPct: number; typedPct: number } | null {
  const total = imported + typed;
  if (!(total > 0)) return null;
  let importedPct = Math.round((imported / total) * 100);
  // A real minority must never print as 0% or 100%: 199 imported and 1 typed is 99/1, not "100% imported, 0% typed".
  if (imported > 0 && typed > 0) importedPct = Math.min(99, Math.max(1, importedPct));
  return { importedPct, typedPct: 100 - importedPct };
}

function sourcesChip(input: TrustInput): SourcesChip | null {
  const imported = Math.max(0, Math.floor(input.sources.imported));
  const typed = Math.max(0, Math.floor(input.sources.typed));
  if (imported + typed < MIN_SOURCE_ENTRIES) return null;
  const shares = sourceShares(imported, typed);
  if (!shares) return null;
  const importedLabel = `${shares.importedPct}% imported`;
  const typedLabel = `${shares.typedPct}% typed`;
  return {
    key: "sources",
    imported,
    typed,
    ...shares,
    importedLabel,
    typedLabel,
    note: SOURCES_NOTE,
    aria: `${importedLabel}, ${typedLabel}, of the last ${TRUST_WINDOW_DAYS} days' entries.`,
    href: null,
  };
}

/** The chips to show, in order: days logged, cash, imported vs typed. Empty when none has anything to say. */
export function trustChips(input: TrustInput): TrustChip[] {
  return [daysChip(input), cashChip(input), sourcesChip(input)].filter((c): c is TrustChip => c !== null);
}
