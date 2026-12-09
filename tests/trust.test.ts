import { describe, expect, it } from "vitest";
import {
  CASH_HREF,
  CASH_STALE_AFTER_DAYS,
  countedWords,
  HABIT_HREF,
  LOGGED_GOOD_SHARE,
  LOGGED_WATCH_SHARE,
  loggedTone,
  MIN_SOURCE_ENTRIES,
  NO_FIGURE,
  SOURCES_NOTE,
  sourceShares,
  trustChips,
  trustWindowStart,
  TRUST_WINDOW_DAYS,
  type CashChip,
  type DaysChip,
  type SourcesChip,
  type TrustInput,
} from "@/lib/analytics/trust";

const base = (over: Partial<TrustInput> = {}): TrustInput => ({
  scope: "book",
  loggedDays: 27,
  trackedWindow: 30,
  cash: { hasCashAccount: true, unaccounted90: 1_200, daysSinceCount: 9, isOnlyCashAccount: false },
  sources: { imported: 62, typed: 38 },
  ...over,
});
const days = (i: TrustInput) => trustChips(i).find((c): c is DaysChip => c.key === "days");
const cash = (i: TrustInput) => trustChips(i).find((c): c is CashChip => c.key === "cash");
const sources = (i: TrustInput) => trustChips(i).find((c): c is SourcesChip => c.key === "sources");

describe("days logged", () => {
  it("says 27 of 30, good, with the ring 90% full and a link to the habit card", () => {
    const c = days(base())!;
    expect(c).toMatchObject({ tone: "good", logged: 27, window: 30, figure: "27", detail: "of 30", label: "days logged", href: HABIT_HREF });
    expect(c.fraction).toBeCloseTo(0.9);
    expect(c.aria.startsWith("27 of 30 days logged")).toBe(true);
  });

  it("good at 80% or more (the habit card's own rule), watch from 50%, low below", () => {
    expect(LOGGED_GOOD_SHARE).toBe(0.8);
    expect(LOGGED_WATCH_SHARE).toBe(0.5);
    expect(days(base({ loggedDays: 24 }))!.tone).toBe("good");
    expect(days(base({ loggedDays: 23 }))!.tone).toBe("warn");
    expect(days(base({ loggedDays: 15 }))!.tone).toBe("warn");
    expect(days(base({ loggedDays: 14 }))!.tone).toBe("danger");
  });

  it("agrees with the integer rule and with the Logging habit card for every window and count", () => {
    for (let w = 1; w <= 30; w++) {
      for (let l = 0; l <= w; l++) {
        const t = loggedTone(l, w);
        expect(t === "good").toBe(l * 5 >= w * 4);
        expect(t === "danger").toBe(l * 2 < w);
      }
    }
  });

  it("100% logged is a full ring and good; 0 of 30 is an empty ring and low", () => {
    const full = days(base({ loggedDays: 30 }))!;
    expect(full.fraction).toBe(1);
    expect(full.tone).toBe("good");
    const none = days(base({ loggedDays: 0 }))!;
    expect(none.fraction).toBe(0);
    expect(none.tone).toBe("danger");
    expect(none.aria).toContain("0 of 30 days logged");
  });

  it("a young book is judged over the days it has", () => {
    const c = days(base({ loggedDays: 4, trackedWindow: 5 }))!;
    expect(c).toMatchObject({ detail: "of 5", tone: "good" });
    expect(c.fraction).toBeCloseTo(0.8);
  });

  it("is left out with no entries at all (the page's window of 1 and 0 logged), and in the one-account view", () => {
    expect(days(base({ loggedDays: 0, trackedWindow: 1 }))).toBeUndefined();
    expect(days(base({ loggedDays: 0, trackedWindow: 0 }))).toBeUndefined();
    expect(days(base({ scope: "account" }))).toBeUndefined();
  });

  it("never claims more days than the window", () => {
    expect(days(base({ loggedDays: 40, trackedWindow: 30 }))!.fraction).toBe(1);
  });
});

describe("cash unaccounted", () => {
  it("shows the days since the count and the figure in whole ringgit, with a link to the cash card", () => {
    const c = cash(base())!;
    expect(c.pill).toBe("9 days ago");
    expect(c.figure.replace(/\s/g, " ")).toBe("RM 12");
    expect(c).toMatchObject({ tone: "good", missing: true, label: "cash unaccounted", href: CASH_HREF });
  });

  it("is left out when the book has no cash account", () => {
    expect(cash(base({ cash: { hasCashAccount: false, unaccounted90: 0, daysSinceCount: null, isOnlyCashAccount: false } }))).toBeUndefined();
  });

  it("warns when cash was never counted or the count is older than 14 days, not at exactly 14", () => {
    const at = (daysSinceCount: number | null) => cash(base({ cash: { ...base().cash, daysSinceCount } }))!;
    expect(CASH_STALE_AFTER_DAYS).toBe(14);
    expect(at(null)).toMatchObject({ tone: "warn", pill: "Never counted" });
    expect(at(15).tone).toBe("warn");
    expect(at(14).tone).toBe("good");
    expect(at(0)).toMatchObject({ tone: "good", pill: "Today" });
    expect(at(1).pill).toBe("1 day ago");
    expect(at(-2).pill).toBe("Today");
    expect(countedWords(30)).toBe("30 days ago");
  });

  it("exactly nothing missing reads RM 0, good, with the words 'nothing missing' and no danger colour", () => {
    const c = cash(base({ cash: { ...base().cash, unaccounted90: 0, daysSinceCount: 0 } }))!;
    expect(c.figure.replace(/\s/g, " ")).toBe("RM 0");
    expect(c).toMatchObject({ tone: "good", missing: false, label: "nothing missing" });
  });

  it("a few sen show as sen, never as RM 0 next to 'unaccounted'", () => {
    const c = cash(base({ cash: { ...base().cash, unaccounted90: 40 } }))!;
    expect(c.figure.replace(/\s/g, " ")).toBe("RM 0.40");
    expect(c.missing).toBe(true);
  });

  it("missing money with a recent count keeps the good pill but marks the figure, and the aria says it all", () => {
    const c = cash(base({ cash: { ...base().cash, unaccounted90: 5_000, daysSinceCount: 2 } }))!;
    expect(c.tone).toBe("good");
    expect(c.missing).toBe(true);
    const a = c.aria.replace(/\s/g, " ");
    expect(a).toContain("2 days ago");
    expect(a).toContain("RM 50 cash unaccounted");
  });

  it("never counted says so and asks for a count, and never claims nothing is missing", () => {
    const c = cash(base({ cash: { ...base().cash, daysSinceCount: null, unaccounted90: 0 } }))!;
    expect(c.aria).toContain("Cash never counted");
    expect(c.aria).toContain("time for another count");
    expect(c).toMatchObject({ tone: "warn", figure: NO_FIGURE, label: "no recent count", missing: false });
    expect(c.aria).not.toContain("nothing missing");
  });

  it("a count older than the 90-day window has nothing to compare; one on the window's first day still counts", () => {
    const at = (daysSinceCount: number) => cash(base({ cash: { ...base().cash, unaccounted90: 0, daysSinceCount } }))!;
    expect(at(120)).toMatchObject({ pill: "120 days ago", figure: NO_FIGURE, label: "no recent count" });
    expect(at(90).label).toBe("no recent count");
    expect(at(89).label).toBe("nothing missing");
  });

  it("a few sen and a whole ringgit sit on either side of the sen cutoff", () => {
    const f = (unaccounted90: number) => cash(base({ cash: { ...base().cash, unaccounted90, daysSinceCount: 1 } }))!.figure.replace(/\s/g, " ");
    expect(f(99)).toBe("RM 0.99");
    expect(f(100)).toBe("RM 1");
  });

  it("clamps nonsense inputs instead of printing them", () => {
    expect(days(base({ loggedDays: -3 }))).toMatchObject({ logged: 0, fraction: 0 });
    const c = cash(base({ cash: { ...base().cash, unaccounted90: -500, daysSinceCount: 1 } }))!;
    expect(c).toMatchObject({ missing: false, label: "nothing missing" });
    expect(c.figure.replace(/\s/g, " ")).toBe("RM 0");
    expect(sources(base({ sources: { imported: -5, typed: 20 } }))).toMatchObject({ importedPct: 0, typedPct: 100 });
  });

  it("in the one-account view only when the chosen account is the only cash account", () => {
    expect(cash(base({ scope: "account" }))).toBeUndefined();
    expect(cash(base({ scope: "account", cash: { ...base().cash, isOnlyCashAccount: true } }))).toBeDefined();
  });
});

describe("imported vs typed", () => {
  it("counts entries: 62 imported and 38 typed is 62% and 38%, the note says what it means", () => {
    const c = sources(base())!;
    expect(c).toMatchObject({ importedPct: 62, typedPct: 38, importedLabel: "62% imported", typedLabel: "38% typed", href: null, note: SOURCES_NOTE });
    expect(c.aria).toContain("62% imported, 38% typed");
    expect(TRUST_WINDOW_DAYS).toBe(90);
  });

  it("the two percents always add up to 100", () => {
    for (let i = 0; i <= 40; i++) {
      for (const t of [0, 1, 3, 7, 13, 40]) {
        const s = sourceShares(i, t);
        if (i + t === 0) expect(s).toBeNull();
        else expect(s!.importedPct + s!.typedPct).toBe(100);
      }
    }
    expect(sourceShares(1, 2)).toEqual({ importedPct: 33, typedPct: 67 });
    expect(sourceShares(1, 1)).toEqual({ importedPct: 50, typedPct: 50 });
    // Rounding, not flooring: 2 of 3 is 67, 101 of 200 is 50.5 up to 51.
    expect(sourceShares(2, 1)).toEqual({ importedPct: 67, typedPct: 33 });
    expect(sourceShares(101, 99)).toEqual({ importedPct: 51, typedPct: 49 });
  });

  it("a real minority never prints as 0% or 100%", () => {
    expect(sourceShares(199, 1)).toEqual({ importedPct: 99, typedPct: 1 });
    expect(sourceShares(1, 199)).toEqual({ importedPct: 1, typedPct: 99 });
    expect(sourceShares(500, 1)).toEqual({ importedPct: 99, typedPct: 1 });
  });

  it("all imported is 100% and 0% typed; all typed is 0% and 100%", () => {
    expect(sources(base({ sources: { imported: 25, typed: 0 } }))).toMatchObject({ importedPct: 100, typedPct: 0 });
    expect(sources(base({ sources: { imported: 0, typed: 25 } }))).toMatchObject({ importedPct: 0, typedPct: 100, importedLabel: "0% imported" });
  });

  it("is left out under the minimum, shown at it", () => {
    expect(MIN_SOURCE_ENTRIES).toBe(10);
    expect(sources(base({ sources: { imported: 4, typed: 5 } }))).toBeUndefined();
    expect(sources(base({ sources: { imported: 0, typed: 0 } }))).toBeUndefined();
    expect(sources(base({ sources: { imported: 5, typed: 5 } }))).toBeDefined();
  });

  it("stays in the one-account view", () => {
    expect(sources(base({ scope: "account" }))).toBeDefined();
  });
});

describe("trustChips", () => {
  it("orders days, cash, sources for the whole book", () => {
    expect(trustChips(base()).map((c) => c.key)).toEqual(["days", "cash", "sources"]);
  });

  it("one account with no cash and a thin record has nothing to say", () => {
    expect(trustChips(base({ scope: "account", sources: { imported: 1, typed: 2 } }))).toEqual([]);
  });

  it("an empty book has no chips", () => {
    expect(
      trustChips({
        scope: "book",
        loggedDays: 0,
        trackedWindow: 1,
        cash: { hasCashAccount: false, unaccounted90: 0, daysSinceCount: null, isOnlyCashAccount: false },
        sources: { imported: 0, typed: 0 },
      }),
    ).toEqual([]);
  });

  it("the window starts 89 days before today, the same 90 days the cash count uses", () => {
    expect(trustWindowStart("2026-12-09")).toBe("2026-09-11");
  });
});

describe("TrustCheck component", () => {
  const render = async (input: TrustInput, className?: string) => {
    const { createElement } = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { TrustCheck } = await import("@/components/insights/TrustCheck");
    return renderToStaticMarkup(createElement(TrustCheck, { chips: trustChips(input), className })).replaceAll(" ", " ");
  };

  it("renders the title, the three chips and the sentence under the bar", async () => {
    const html = await render(base(), "order-10");
    expect(html).toContain("Can I trust this?");
    expect(html).toContain("order-10");
    expect(html).toContain("grid-cols-3");
    expect(html).toContain("days logged");
    expect(html).toContain("of 30");
    expect(html).toContain("9 days ago");
    expect(html).toContain("RM 12");
    expect(html).toContain("cash unaccounted");
    expect(html).toContain("62% imported");
    expect(html).toContain("38% typed");
    expect(html).toContain(SOURCES_NOTE.replace("'", "&#x27;"));
    expect(html).not.toContain("use client");
  });

  it("links the ring to the habit card and the cash chip to the cash card, each with a name that holds its visible text", async () => {
    const html = await render(base());
    expect(html).toContain('href="#habit"');
    expect(html).toContain('href="#cash"');
    expect(html).toContain('aria-label="27 of 30 days logged. On track."');
    expect(html).toContain('aria-label="9 days ago. RM 12 cash unaccounted in the last 90 days.');
    expect(html).toContain('role="img" aria-label="62% imported, 38% typed');
  });

  it("uses the shared pill classes and marks missing cash in the danger text colour", async () => {
    const html = await render(base());
    expect(html).toContain("pill tag-good");
    expect(html).toContain("text-danger");
    const stale = await render(base({ cash: { ...base().cash, daysSinceCount: null, unaccounted90: 0 } }));
    expect(stale).toContain("pill tag-warn");
    expect(stale).toContain("Never counted");
    expect(stale).toContain("no recent count");
    expect(stale).not.toContain("nothing missing");
    expect(stale).not.toContain("text-danger");
    const clear = await render(base({ cash: { ...base().cash, daysSinceCount: 3, unaccounted90: 0 } }));
    expect(clear).toContain("nothing missing");
  });

  it("says the cash and imported figures look back 90 days, and wraps the cash pill instead of overflowing", async () => {
    const html = await render(base());
    expect(html).toContain("cover the last 90 days");
    expect(html).toContain("whitespace-normal");
    expect(html).not.toContain("<span aria-hidden"); // a span may not hold the chip's block children
  });

  it("two chips use two columns: one account that is the only cash account", async () => {
    const html = await render(base({ scope: "account", cash: { ...base().cash, isOnlyCashAccount: true } }));
    expect(html).toContain("grid-cols-2");
    expect(html).toContain("cash unaccounted");
    expect(html).toContain("62% imported");
  });

  it("a 100% imported bar is one accent segment; a 0% one has none", async () => {
    const all = await render(base({ sources: { imported: 30, typed: 0 } }));
    expect(all).toContain("width:100%");
    expect(all).toContain("0% typed");
    const none = await render(base({ sources: { imported: 0, typed: 30 } }));
    expect(none).not.toContain("bg-accent-strong");
    expect(none).toContain("100% typed");
  });

  it("draws the ring with the shared classes and no raw colours", async () => {
    const html = await render(base());
    expect(html).toContain("stroke-good");
    expect(html).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
    expect(html).not.toContain("var(--");
  });

  it("one account: only the chips it supports, fewer columns; nothing at all renders nothing", async () => {
    const html = await render(base({ scope: "account" }));
    expect(html).not.toContain("days logged");
    expect(html).not.toContain("cash unaccounted");
    expect(html).toContain("grid-cols-1");
    expect(await render(base({ scope: "account", sources: { imported: 0, typed: 3 } }))).toBe("");
  });
});
