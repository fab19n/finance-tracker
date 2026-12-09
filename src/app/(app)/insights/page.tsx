import { AlertCircle, AlertTriangle, CheckCircle2 } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { reconcileCashAction } from "@/app/actions/cash";
import { AccountChips } from "@/components/AccountChips";
import { AgainstUsual } from "@/components/insights/AgainstUsual";
import { FixList } from "@/components/insights/FixList";
import { HealthCheck } from "@/components/insights/HealthCheck";
import { NetWorth } from "@/components/insights/NetWorth";
import { PayBars } from "@/components/insights/PayBars";
import { TrustCheck } from "@/components/insights/TrustCheck";
import { RegularPayments } from "@/components/insights/RegularPayments";
import { WeekdayRhythm } from "@/components/insights/WeekdayRhythm";
import { MoreHeader } from "@/components/MoreHeader";
import { scorecard } from "@/lib/analytics/health";
import { detectLeaks, headlineSavings, WHOLE_BOOK_FINDINGS } from "@/lib/analytics/leakage";
import { detectRecurring } from "@/lib/analytics/recurring";
import { periodName } from "@/lib/analytics/dashboard-text";
import { rekeyRows, resolvePeriod } from "@/lib/analytics/periods";
import { budgetProgress, monthTotals, paycheckIn } from "@/lib/analytics/summary";
import { trustChips, trustWindowStart } from "@/lib/analytics/trust";
import { weekdayExcludeKeys } from "@/lib/analytics/weekday";
import { MonthNav } from "@/components/MonthNav";
import { PeriodToggle } from "@/components/PeriodToggle";
import { daysBetween, monthLabel, shiftDays, shortDate, todayISO } from "@/lib/dates";
import { buildAdvice } from "@/lib/investing/advisor";
import { formatRM } from "@/lib/money";
import { asBillTxs, descriptionMatchesBill, evaluateBills, toBudgetBills } from "@/lib/plan/bills";
import { getAccountBalances } from "@/lib/queries/accounts";
import { listFlowRows } from "@/lib/queries/analytics";
import { getCashStatus } from "@/lib/queries/cash";
import { getAdviceInput } from "@/lib/queries/investments";
import { getEntrySources } from "@/lib/queries/entry-sources";
import { getNetWorthSeries } from "@/lib/queries/net-worth-series";
import { getSharedBills } from "@/lib/queries/shares";
import { qs, withAccount, type SearchParams } from "@/lib/queries/filters";
import { getPlan, listSalaries } from "@/lib/queries/plan";
import { cycleLabel } from "@/lib/plan/cycle";
import { listCategories } from "@/lib/queries/reference";
import { getSettings } from "@/lib/settings";

/** The logging-habit strip is the last 14 days (fewer when the data is younger); the sentence under it counts 30. */
const STRIP_DAYS = 14;

export const metadata: Metadata = { title: "Insights" };

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function InsightsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await connection();
  const sp = await searchParams;
  const today = todayISO();
  const [settings, salaries] = await Promise.all([getSettings(), listSalaries()]);
  // The same period Home is showing: a pay cycle once a salary was recorded (or ?view=), else a calendar month.
  const choice = resolvePeriod({ today, salaryDates: salaries.map((s) => s.date), paydayDay: settings.paydayDay, view: first(sp.view), month: first(sp.month) });
  const { view, period, month, isCurrent, unit } = choice;
  const nameOf = (m: string) => periodName(m, month, !!period);
  // Three earlier periods are the baseline for "above your usual", so look back past the one on screen.
  const lookBack = shiftDays(choice.start, -130) < shiftDays(today, -150) ? shiftDays(choice.start, -130) : shiftDays(today, -150);
  const [allRows, categories, cash, plan, balances, adviceInput] = await Promise.all([
    listFlowRows(lookBack, today),
    listCategories(),
    getCashStatus(todayISO()),
    getPlan(today),
    getAccountBalances(true),
    getAdviceInput(),
  ]);

  // One account on its own (?account=): the findings its own entries can support. An investment account has no spending to
  // look at, so it isn't offered; an unknown id is ignored.
  const accountId = Number(first(sp.account)) || null;
  const accountChoice = balances.find((a) => a.id === accountId && a.type !== "investment") ?? null;
  // Net worth is every account at once, so one account's view leaves it (and its queries) out.
  const [[netWorth, shared], entrySources] = await Promise.all([
    accountChoice ? Promise.resolve([null, null] as const) : Promise.all([getNetWorthSeries(today), getSharedBills(today).catch(() => null)]),
    // Imported against typed entries over the cash chip's 90 days: for the chosen account in its own view.
    getEntrySources(trustWindowStart(today), today, accountChoice?.id ?? null),
  ]);
  // Money others owe you is kept apart from net worth: the Shared bills total, and only when there are shared bills.
  const owedToYou = shared && shared.bills.length > 0 ? shared.owedToYou : 0;
  const rows = accountChoice ? allRows.filter((r) => r.accountId === accountChoice.id) : allRows;
  // Budgets, creep and wants are judged over the period's own rows (Home's re-keying), the rest over real dates.
  const keyed = choice.periods ? rekeyRows(allRows, choice.periods) : allRows;
  const periodRows = accountChoice ? keyed.filter((r) => r.accountId === accountChoice.id) : keyed;
  const accountQuery = accountChoice ? `&account=${accountChoice.id}` : "";
  const homeHref = (m: string) => `/dashboard${qs({ view, month: m, account: accountChoice?.id })}`;
  // The cash finding is one account's story only when that account is the only cash account (the count adds them all up).
  const cashView = accountChoice?.type === "cash" && cash.accounts.length === 1;
  const chips = balances
    .filter((a) => a.type !== "investment" && (!a.archived || a.id === accountChoice?.id))
    .map((a) => ({ id: a.id, name: a.name, balance: a.balance, cardColor: a.cardColor, href: `/insights${qs({ view, month, account: a.id })}` }));

  // Which bills are paid is judged for the same period as the findings and the budgets (Home does the same).
  const budgetBills = toBudgetBills(
    evaluateBills(
      plan.bills.map((b) => b.bill),
      { start: choice.start, end: choice.end },
      asBillTxs(allRows),
      today,
    ),
  );

  const entriesOfCategory = (id: number) => `/transactions${qs(period ? { month: "all", from: period.start, to: period.end, category: id } : { month, category: id })}`;

  const insights = detectLeaks({
    rows,
    today,
    categories: categories.map((c) => ({ id: c.id, name: c.name, icon: c.icon, monthlyBudget: c.monthlyBudget })),
    assumptions: { sp500ReturnPct: settings.sp500ReturnPct, horizonYears: settings.horizonYears },
    cash: { unaccounted90: cash.unaccounted90, withdrawn90: cash.withdrawn90 },
    flows: plan.flows,
    billItems: plan.bills.map((b) => b.bill.name),
    budgetBills,
    period: {
      rows: periodRows,
      month,
      day: choice.dayNow,
      elapsed: choice.elapsed,
      total: choice.total,
      current: isCurrent,
      unit,
      nameOf,
      entries: entriesOfCategory,
      home: homeHref,
    },
    // Budgets, wants against total income and the payday/savings routine are about every account at once: wrong, not just
    // partial, on one account's rows.
    omit: accountChoice ? WHOLE_BOOK_FINDINGS.filter((k) => !(k === "cash_unaccounted" && cashView)) : undefined,
  }).map((i) => ({ ...i, href: i.href ? withAccount(i.href, accountChoice?.id) : undefined }));
  const headline = headlineSavings(insights);
  const recurring = detectRecurring(rows, today).filter((r) => r.active);
  const isBill = (item: string) => plan.bills.some((b) => descriptionMatchesBill(b.bill, item));
  // Bills and regular charges are planned, so the weekday chart leaves them out exactly as the weekend finding does.
  const weekdayKeys = weekdayExcludeKeys(rows, today, plan.bills.map((b) => b.bill.name));

  // Pay for "share of pay": what landed in the period when a real paycheck did, else what you expect, else unknown.
  const periodIncome = monthTotals(periodRows, month).income;
  const regularPay = paycheckIn(periodIncome, settings.expectedIncome) ? periodIncome : settings.expectedIncome > 0 ? settings.expectedIncome : null;

  // The health check is about every account at once, so one account's view leaves it out.
  const emergency = buildAdvice(adviceInput).emergency;
  const health = accountChoice
    ? []
    : scorecard({
        rows: periodRows,
        month,
        inProgress: isCurrent,
        expectedIncome: settings.expectedIncome,
        fixed: { billsMonthly: plan.commitments.monthly, regular: recurring, isBill },
        budgets: budgetProgress(periodRows, categories, month, choice.dayNow, { elapsed: choice.elapsed, total: choice.total, bills: budgetBills }),
        runway: { monthsCovered: emergency.monthsCovered, goalMonths: settings.emergencyMonths, known: adviceInput.monthsOfData >= 1 && adviceInput.avgMonthlyExpense > 0 },
        hrefs: {
          "left-over": `/transactions${qs(period ? { month: "all", from: period.start, to: period.end } : { month })}`,
          budgets: homeHref(month),
        },
      });

  const since30 = shiftDays(today, -29);
  const loggedOn = new Set(rows.filter((r) => r.date >= since30).map((r) => r.date));
  const loggedDays = loggedOn.size;
  const dataSpanDays = rows.length ? daysBetween(rows[0].date, today) + 1 : 0;
  const trackedWindow = Math.min(30, Math.max(dataSpanDays, 1));
  const stripLength = Math.min(STRIP_DAYS, trackedWindow);
  const strip = Array.from({ length: stripLength }, (_, i) => {
    const date = shiftDays(today, i - (stripLength - 1));
    return { date, logged: loggedOn.has(date) };
  });
  const stripLogged = strip.filter((d) => d.logged).length;
  const gaps = strip.filter((d) => !d.logged).map((d) => shortDate(d.date));

  const recon = first(sp.recon);
  const reconAmt = Number(first(sp.amt) ?? 0);
  const daysSinceRecon = cash.lastReconciled ? daysBetween(cash.lastReconciled, today) : null;
  const needsCount = cash.accounts.length > 0 && (daysSinceRecon === null || daysSinceRecon > 14);
  const cashOnRecord = cash.accounts.reduce((s, a) => s + a.ledgerBalance, 0);

  // How far the figures above can be believed: logging, the cash count and how much came from a bank statement.
  const trust = trustChips({
    scope: accountChoice ? "account" : "book",
    loggedDays,
    trackedWindow,
    cash: { hasCashAccount: cash.accounts.length > 0, unaccounted90: cash.unaccounted90, daysSinceCount: daysSinceRecon, isOnlyCashAccount: cashView },
    sources: entrySources,
  });

  return (
    <div className="space-y-3 md:space-y-4">
      <MoreHeader title="Insights" subtitle={accountChoice ? `${accountChoice.name} · where it leaks, found from its own entries.` : "Where your money leaks, found from your own entries."} />

      {/* Every account together, or one on its own (each chip shows its real balance now). */}
      <AccountChips label="Show one account" accounts={chips} selectedId={accountChoice?.id ?? null} allHref={`/insights${qs({ view, month })}`} />
      {accountChoice && (
        <p className="sub px-1">
          Showing only what {accountChoice.name}&apos;s own entries can tell. Findings that need every account step aside: budgets, wants against your whole income,
          the payday and savings routine{cashView ? "" : ", the cash count"} and your logging habit.{" "}
          <Link href={`/insights${qs({ view, month })}`} className="font-extrabold text-accent-strong underline underline-offset-2">
            See everything
          </Link>
        </p>
      )}

      <div className="flex flex-col gap-2.5 md:flex-row md:items-center md:gap-3">
        <PeriodToggle view={view} account={accountChoice?.id} month={month} path="/insights" />
        <MonthNav
          month={month}
          maxMonth={choice.nowMonth}
          minMonth={choice.oldestMonth}
          path="/insights"
          sublabel={period ? cycleLabel(period) : undefined}
          query={`view=${view}${accountQuery}`}
          className="md:w-72"
        />
      </div>

      <p className="sub px-1">
        Judged over {nameOf(month)}
        {isCurrent ? " so far" : ""} ({period ? cycleLabel(period) : monthLabel(month)}), the same {unit} Home shows; habits and regular charges look back 60 to 90 days.{" "}
        <Link href={homeHref(month)} className="font-extrabold text-accent-strong underline underline-offset-2">
          See {nameOf(month)} on Home
        </Link>
      </p>

      {/* Phone: one column in the order net worth, health check, pay bars, what to fix, against your usual, regular payments,
          weekday rhythm, cash, habit. From lg: the first five on the left, the rest on the right. The wrappers are `contents` on a phone so `order` can interleave them. */}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3 md:gap-4 lg:grid-cols-2 lg:items-start">
        <div className="contents lg:flex lg:flex-col lg:gap-4">
          {netWorth && <NetWorth series={netWorth} owedToYou={owedToYou} className="order-1 my-1" />}
          {health.length > 0 && (
            <div className="order-2">
              <HealthCheck tiles={health} />
            </div>
          )}
          {!accountChoice && (
            <div className="order-3">
              <PayBars flows={plan.flows} expectedIncome={settings.expectedIncome} hasAccounts={!!plan.roles.spending && !!plan.roles.savings} />
            </div>
          )}
          <div className="order-4">
            <FixList insights={insights} headline={headline} horizonYears={settings.horizonYears} sp500ReturnPct={settings.sp500ReturnPct} young={rows.length < 40} />
          </div>
          <AgainstUsual
            className="order-5"
            rows={periodRows}
            month={month}
            day={choice.dayNow}
            unit={unit}
            categories={categories}
            entries={(id) => withAccount(entriesOfCategory(id), accountChoice?.id)}
          />
        </div>

        <div className="contents lg:flex lg:flex-col lg:gap-4">
          <div className="order-6">
            <RegularPayments recurring={recurring} pay={regularPay} isBill={isBill} showShare={!accountChoice} period={period ? "cycle" : "month"} />
          </div>
          <div className="order-7">
            <WeekdayRhythm rows={rows} keyedRows={periodRows} today={today} excludeKeys={weekdayKeys} nowMonth={choice.nowMonth} periods={choice.periods} unit={unit} />
          </div>
          {(!accountChoice || accountChoice.type === "cash") && cash.accounts.length > 0 && (
            <section id="cash" className="card order-8 scroll-mt-20 space-y-3" aria-labelledby="cash-h">
              <div>
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <h2 id="cash-h" className="h2">
                    Count your cash
                  </h2>
                  {cash.accounts.length > 0 && <span className="pill num bg-card-subtle text-muted">Cash · {formatRM(cashOnRecord)} on record</span>}
                </div>
                <p className="sub mt-1 leading-relaxed">
                  Cash is where &quot;every penny&quot; usually breaks. Count what&apos;s in your wallet and the gap becomes a logged &quot;Unaccounted cash&quot; expense - so
                  the leak is visible.
                </p>
              </div>

              {recon === "shortfall" && (
                <p role="status" className="banner banner-warn">
                  <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden />
                  Cash was {formatRM(reconAmt)} short of the books. Booked as Unaccounted cash.
                </p>
              )}
              {recon === "surplus" && (
                <p role="status" className="banner banner-good">
                  <CheckCircle2 size={16} className="mt-0.5 shrink-0" aria-hidden />
                  You had {formatRM(reconAmt)} more cash than the books said. Booked as a cash adjustment.
                </p>
              )}
              {recon === "match" && (
                <p role="status" className="banner banner-good">
                  <CheckCircle2 size={16} className="mt-0.5 shrink-0" aria-hidden />
                  Spot on - your books match your wallet.
                </p>
              )}
              {recon === "invalid" && (
                <p role="alert" className="banner banner-danger">
                  <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden />
                  Enter the amount you counted, e.g. 85.50.
                </p>
              )}

              <form action={reconcileCashAction} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2.5">
                  <div className="col-span-2">
                    <label className="label" htmlFor="cash-account">
                      Account
                    </label>
                    <select id="cash-account" name="accountId" className="input">
                      {cash.accounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} (books: {formatRM(a.ledgerBalance)})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="label" htmlFor="actual">
                      Actually counted (RM)
                    </label>
                    <input id="actual" name="actual" inputMode="decimal" placeholder="0.00" required className="input" />
                  </div>
                  <button className="btn-primary self-end">Reconcile</button>
                </form>
              <p className={`text-xs ${needsCount ? "font-extrabold text-warn" : "font-bold text-muted"}`}>
                {daysSinceRecon === null
                  ? "You haven't counted your cash yet - try it now."
                  : daysSinceRecon === 0
                    ? "Counted today."
                    : `Last counted ${daysSinceRecon} day${daysSinceRecon === 1 ? "" : "s"} ago${needsCount ? " - time for another count." : "."}`}
              </p>
            </section>
          )}

          {!accountChoice && (
            <section id="habit" className="card order-9 scroll-mt-20" aria-labelledby="habit-h">
              <div className="mb-2.5 flex items-baseline justify-between gap-3">
                <h2 id="habit-h" className="h2">
                  Logging habit
                </h2>
                <p className="sub whitespace-nowrap">
                  Last {stripLength} day{stripLength === 1 ? "" : "s"}
                </p>
              </div>
              {/* accent = a day with an entry, grey = a gap; the sentence and the list of gaps below say the same in words */}
              <div className="flex gap-1" role="img" aria-label={`Logged on ${stripLogged} of the last ${stripLength} days`}>
                {strip.map((d) => (
                  <div key={d.date} className={`h-7 flex-1 rounded-lg ${d.logged ? "bg-accent-strong" : "bg-card-subtle"}`} />
                ))}
              </div>
              <p className="mt-2.5 text-[13px] font-bold">
                You logged something on <strong className="font-black">{loggedDays}</strong> of the last {trackedWindow} days.
              </p>
              <p className="sub mt-0.5 leading-relaxed">
                {loggedDays >= trackedWindow * 0.8
                  ? "Great consistency - this is what makes the insights trustworthy."
                  : "Gaps usually mean forgotten spending. Logging right after you pay is the habit that matters most."}
              </p>
              {gaps.length > 0 && <p className="sub mt-1">Gaps: {gaps.join(", ")}.</p>}
            </section>
          )}

        </div>
      </div>

      <TrustCheck chips={trust} />
    </div>
  );
}
