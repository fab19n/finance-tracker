import Link from "next/link";
import type { ReactNode } from "react";
import { ActionForm } from "@/components/ActionForm";
import { Money } from "@/components/Money";
import { SubmitButton } from "@/components/SubmitButton";
import { applyBudgetSuggestions } from "@/app/actions/settings";
import { formatRM, formatRMWhole } from "@/lib/money";
import { fitHeadline, liveHeadline } from "@/lib/plan/budget-fit-text";
import type { BudgetCheck } from "@/lib/queries/budget-check";

const TONE = { good: "tag-good", warn: "tag-warn", danger: "tag-danger", info: "tag-info" } as const;
const TONE_WORD = { good: "Fits", warn: "Tight", danger: "Over", info: "No pay yet" } as const;
const LINK = "font-extrabold text-accent-strong underline-offset-2 hover:underline";

/**
 * "Do my budgets fit?": the budgets against the money. On top, the plan (pay - bills - goal - buffer = the room, and what the
 * budgets ask of it), with trims that would make it fit; under it, during a pay cycle, what each budget can still take
 * without eating into the goal. `showLive` is off where the live limits are shown elsewhere.
 */
export function BudgetFitCard({
  check,
  showLive = true,
  editHref = "/settings?tab=categories",
  back = "/plan",
}: {
  check: BudgetCheck;
  showLive?: boolean;
  editHref?: string | null;
  /** Where "Set" returns to (this page, with no #fragment: the notice is added as a query). */
  back?: string;
}) {
  const { fit, live } = check;
  if (!check.hasBudgets) {
    return (
      <p className="card sub leading-relaxed">
        <span className="label">Do my budgets fit?</span>
        No budgets yet. Give a category a limit in{" "}
        <Link href="/settings?tab=categories" className={LINK}>
          Settings
        </Link>{" "}
        and this checks them all against your pay, your bills and your savings goal.
      </p>
    );
  }
  const head = fitHeadline(fit);
  const trims = fit.rows.filter((r) => r.suggested !== null);
  const belowBills = fit.rows.filter((r) => r.belowBills);
  const usualWord = check.usualUnit === "cycle" ? "pay cycles" : "months";
  const lines: { label: ReactNode; sen: number; sign: "" | "−" | "=" }[] =
    fit.state === "no-pay"
      ? []
      : [
          { label: "Pay", sen: fit.income, sign: "" },
          { label: "Bills due this cycle", sen: fit.bills, sign: "−" },
          {
            label: fit.goal > 0 ? "Savings goal" : (
              <>
                Savings goal ·{" "}
                <Link href="/settings?tab=payday#savings-goal" className={LINK}>
                  set one
                </Link>
              </>
            ),
            sen: fit.goal,
            sign: "−",
          },
          { label: "Buffer", sen: fit.buffer, sign: "−" },
          { label: "Room for budgets", sen: fit.room, sign: "=" },
          { label: "Your budgets, less their bills", sen: fit.budgeted, sign: "−" },
          ...(fit.unbudgeted > 0 ? [{ label: "Usually spent with no budget", sen: fit.unbudgeted, sign: "−" as const }] : []),
        ];

  return (
    <section className="card space-y-3" aria-labelledby="fit-h">
      <div className="flex items-center justify-between gap-3">
        <h2 id="fit-h" className="label !mb-0">
          Do my budgets fit?
        </h2>
        <span className={`pill ${TONE[head.tone]}`}>{TONE_WORD[head.tone]}</span>
      </div>
      <p className="text-[13.5px] font-semibold leading-snug">
        {head.text}
        {fit.state === "no-pay" && (
          <>
            {" "}
            <Link href="/settings?tab=payday" className={LINK}>
              Payday settings
            </Link>
          </>
        )}
      </p>

      {lines.length > 0 && (
        <dl className="space-y-1 text-[13px]">
          {lines.map((l, i) => (
            <div key={i} className={`flex items-baseline justify-between gap-3 ${l.sign === "=" ? "border-t border-line pt-1 font-extrabold" : ""}`}>
              <dt className="min-w-0 text-muted">{l.label}</dt>
              <dd className="num shrink-0 font-bold">
                {l.sign === "−" && l.sen > 0 ? "− " : l.sen < 0 ? "− " : ""}
                <Money sen={Math.abs(l.sen)} />
              </dd>
            </div>
          ))}
          <div className="flex items-baseline justify-between gap-3 border-t border-line pt-1 font-extrabold">
            <dt>{fit.gap >= 0 ? "To spare" : "Over by"}</dt>
            <dd className={`num shrink-0 ${fit.gap >= 0 ? "text-good" : "text-danger"}`}>
              <Money sen={Math.abs(fit.gap)} />
            </dd>
          </div>
        </dl>
      )}

      {belowBills.map((r) => (
        <p key={r.categoryId} className="banner banner-warn text-[13px]">
          <span className="min-w-0">
            <b>{r.name}:</b> its budget ({formatRM(r.budget)}) is less than its bills ({formatRM(r.billPart)}), so it will always read over.
          </span>
        </p>
      ))}

      {trims.length > 0 && (
        <div className="space-y-1.5">
          <p className="label !mb-0">To fit, change</p>
          <ul className="rows">
            {trims.map((r) => (
              <li key={r.categoryId} className="flex items-center gap-3 py-2">
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-[13.5px] font-bold">{r.name}</span>
                  <span className="num text-[13px] font-bold">
                    <span className="sr-only">from </span>
                    <span className="text-muted line-through">{formatRMWhole(r.budget)}</span> <span aria-hidden>→</span>
                    <span className="sr-only"> to </span> {formatRMWhole(r.suggested!)}
                  </span>
                  {r.usual !== null && <span className="sub">You usually spend {formatRMWhole(r.usual + r.billPart)}</span>}
                </span>
                <ActionForm action={applyBudgetSuggestions} className="shrink-0">
                  <input type="hidden" name="back" value={back} />
                  <input type="hidden" name="pick" value={`${r.categoryId}:${r.suggested}`} />
                  <SubmitButton className="btn btn-sm" pendingLabel="Setting..." aria-label={`Set ${r.name} to ${formatRMWhole(r.suggested!)}`}>
                    Set
                  </SubmitButton>
                </ActionForm>
              </li>
            ))}
          </ul>
          {trims.length > 1 && (
            <ActionForm action={applyBudgetSuggestions}>
              <input type="hidden" name="back" value={back} />
              {trims.map((r) => (
                <input key={r.categoryId} type="hidden" name="pick" value={`${r.categoryId}:${r.suggested}`} />
              ))}
              <SubmitButton className="btn-primary w-full" pendingLabel="Setting...">
                Set all {trims.length}
              </SubmitButton>
            </ActionForm>
          )}
        </div>
      )}

      {showLive && live && (
        <div className="space-y-1.5 border-t border-line pt-3">
          <p className="label !mb-0">This cycle so far</p>
          <p className="text-[13px] font-semibold leading-snug">{liveHeadline(live, fit.goal)}</p>
          {live.state === "short" && (
            <ul className="rows">
              {fit.rows
                .filter((r) => (live.byCategory.get(r.categoryId)?.left ?? 0) > 0)
                .map((r) => {
                  const l = live.byCategory.get(r.categoryId)!;
                  return (
                    <li key={r.categoryId} className="flex items-center justify-between gap-3">
                      <span className="min-w-0 truncate text-[13.5px] font-bold">{r.name}</span>
                      <span className="num shrink-0 text-[13px] font-bold">
                        {formatRMWhole(l.onGoal)} <span className="sub font-semibold">of {formatRMWhole(l.left)} left</span>
                      </span>
                    </li>
                  );
                })}
            </ul>
          )}
        </div>
      )}

      <p className="sub leading-relaxed">
        {check.usualOver > 0
          ? `"Usually" is your average over the last ${check.usualOver} ${check.usualOver === 1 ? usualWord.replace(/s$/, "") : usualWord}, bills left out.`
          : "No full past period yet, so spending in categories with no budget isn't counted."}{" "}
        {editHref && (
          <Link href={editHref} className={LINK}>
            Change budgets
          </Link>
        )}
      </p>
    </section>
  );
}
