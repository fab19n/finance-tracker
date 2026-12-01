"use client";

import { AlertTriangle, ArrowRight, Check, CheckCircle2, ChevronDown, FileText, Loader2, Lock, Upload, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { commitImport, previewStatement } from "@/app/actions/import";
import { ConfirmSubmit } from "@/components/ConfirmSubmit";
import { Toggle } from "@/components/Toggle";
import { BACK_TO_MORE, PageHeader } from "@/components/PageHeader";
import type { CommitResult, PreviewOk, PreviewResult } from "@/lib/import/api-types";
import type { ClassifiedRow, Proposal, ProposalKind } from "@/lib/import/classify";
import { booksAfter, canUnpair, confirmPair, leftoverEntries, pairAgain, pairsOf, unpair } from "@/lib/import/compare";
import { dayLabel } from "@/lib/dates";
import { clearDraft, fingerprint, lastDraft, loadDraft, saveDraft, type Draft } from "@/lib/import/draft";
import { IMPORT_TOO_LARGE, MAX_IMPORT_BYTES } from "@/lib/import/limits";
import { groupByPayee, payeeKey, takesPayeeDecision, type PayeeGroup } from "@/lib/import/payees";
import { breakDetails, chainMismatches, describeBreak, describeFix, repairCandidates, type ChainRow, type Fix } from "@/lib/import/repair";
import { confirmEdited, needsLook as rowNeedsLook, rowIncomplete, watchAfterEdit } from "@/lib/import/review";
import { formatRM } from "@/lib/money";
import { BooksView } from "./BooksView";
import { ColumnMapper } from "./ColumnMapper";
import { UndoImport } from "./UndoImport";

type Account = { id: number; name: string; type: string; purpose: string | null };
type Category = { id: number; name: string; type: "income" | "expense"; icon: string };
type Bill = { id: number; name: string };
type Share = { id: number; label: string };

type EditRow = ClassifiedRow & {
  kind: ProposalKind;
  categoryId: number | null;
  item: string;
  billId: number | null;
  /** Money in from someone who shares one of your bills. */
  shareId: number | null;
  transferAccountId: number | null;
  remember: boolean;
  /** The user touched this row, so changes to similar rows no longer overwrite it. */
  edited: boolean;
  /** "Looks right": you checked it, so it leaves "Needs a look" (see lib/import/review.ts). */
  confirmed: boolean;
  /** It was flagged when you changed it, so it stays in "Needs a look" until confirmed. */
  watch: boolean;
  /** A repair of a balance break was applied to this line (what it was before, so it can be undone). `for` = the break an added balancing line covers. */
  fix?: AppliedFix | null;
  /** You said this line is NOT the entry it was matched to: the match as it was, so you can change your mind. */
  paired?: Proposal | null;
};

type AppliedFix = {
  type: Fix["kind"];
  for?: number;
  was: Pick<EditRow, "amount" | "balance" | "kind" | "categoryId" | "proposal" | "signedBy">;
};

type Filter = "attention" | "new" | "all" | "skipped";
type View = "books" | "line" | "payee";
const PAGE = 60;

/** Open side by side when there is something to compare: a pair that isn't plainly the same, or an entry with no line. */
function startView(rows: EditRow[], books: PreviewOk["books"]): View {
  return rows.some((r) => r.proposal.match?.kind === "adds-up" || r.proposal.match?.kind === "days-apart") || leftoverEntries(books, rows).length > 0 ? "books" : "line";
}

const KIND_LABEL: Record<ProposalKind, string> = { expense: "Spending", income: "Income", transfer: "Transfer", skip: "Skip" };

/**
 * What a pill or banner colour means here. good = matched / adds up; warn = needs a look; danger = doesn't add up;
 * accent = something you did (your choice, a link you made). Every one also carries words (and an icon), never colour alone.
 */
type Tone = "good" | "warn" | "danger" | "accent";
const PILL: Record<Tone, string> = {
  good: "tag-good",
  warn: "tag-warn",
  danger: "tag-danger",
  accent: "tag-info",
};
const BANNER = { good: "banner banner-good", warn: "banner banner-warn", danger: "banner banner-danger" } as const;

/** A status pill that may run to two lines (the reasons are whole sentences); it is still a full pill when it fits on one. */
function Status({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className={`pill min-w-0 max-w-full shrink items-start whitespace-normal rounded-2xl text-left leading-snug ${PILL[tone]}`}>
      {tone === "good" ? (
        <Check size={12} strokeWidth={3} className="mt-px shrink-0" aria-hidden />
      ) : tone === "accent" ? null : (
        <AlertTriangle size={12} className="mt-px shrink-0" aria-hidden />
      )}
      <span className="min-w-0">{children}</span>
    </span>
  );
}

function toEdit(r: ClassifiedRow): EditRow {
  const p = r.proposal;
  return { ...r, kind: p.kind, categoryId: p.categoryId, item: p.item, billId: p.billId, shareId: p.shareId, transferAccountId: p.transferAccountId, remember: false, edited: false, confirmed: false, watch: false };
}

/** Local storage, or null where it is blocked (a private window): the review then simply can't be resumed. */
function store(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

async function fingerprintOf(file: File | null, text: string): Promise<string | null> {
  if (file) return fingerprint(new Uint8Array(await file.arrayBuffer()));
  return text.trim() ? fingerprint(text.trim()) : null;
}

/** What to run again when "Try again" is pressed after the PC couldn't be reached. */
type Retry = { kind: "read"; overrides?: object; asAccount?: number } | { kind: "save" };

export function ImportWizard({ accounts, categories, bills, shares }: { accounts: Account[]; categories: Category[]; bills: Bill[]; shares: Share[] }) {
  const statementAccounts = accounts.filter((a) => a.type !== "investment");
  const [accountId, setAccountId] = useState<number>((statementAccounts.find((a) => a.purpose === "spending") ?? statementAccounts[0])?.id ?? 0);
  const [file, setFile] = useState<File | null>(null);
  const [text, setText] = useState("");
  const [password, setPassword] = useState("");
  // Kept between statements: every file in a batch should start from the same day.
  const [startDate, setStartDate] = useState("");
  const [needPassword, setNeedPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mapping, setMapping] = useState<{ sample: string[][] } | null>(null);
  const [preview, setPreview] = useState<PreviewOk | null>(null);
  const [rows, setRows] = useState<EditRow[]>([]);
  const [filter, setFilter] = useState<Filter>("attention");
  const [shown, setShown] = useState(PAGE);
  // Side by side (the statement against your books), by line (every line its own decision) or by payee (one for all of a payee's lines).
  const [view, setView] = useState<View>("line");
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  // A line is compact (name, category, amount) until it is tapped; one that needs a look opens by itself. `true`/`false` here is the person's own choice.
  const [manual, setManual] = useState<Record<string, boolean>>({});
  const [setOpening, setSetOpening] = useState(true);
  const [ack, setAck] = useState(false);
  const [ackAccount, setAckAccount] = useState(false);
  const [result, setResult] = useState<Extract<CommitResult, { ok: true }> | null>(null);
  const [pending, start] = useTransition();
  // The PC couldn't be reached (the call threw): nothing was changed, and what to run again.
  const [unreachable, setUnreachable] = useState<Retry | null>(null);
  const [undone, setUndone] = useState(false);
  // The statement's fingerprint and any saved review of it (see lib/import/draft.ts).
  const [fp, setFp] = useState<string | null>(null);
  const [offer, setOffer] = useState<Draft | null>(null);
  const [unfinished, setUnfinished] = useState<{ fileName: string | null; savedAt: string } | null>(null);
  const latestDraft = useRef<Draft | null>(null);
  // Re-reading a CSV with other columns, from the review screen.
  const [remap, setRemap] = useState(false);
  // The password box takes focus when it appears, so a keyboard or screen-reader user lands on what is being asked.
  const passwordBox = useRef<HTMLInputElement>(null);

  const account = accounts.find((a) => a.id === accountId);

  // A review left unfinished on this device (a reload, a phone that went to sleep): say so on the upload screen.
  useEffect(() => {
    let live = true;
    void Promise.resolve().then(() => {
      const s = store();
      const last = s ? lastDraft(s) : null;
      if (live) setUnfinished(last ? { fileName: last.fileName, savedAt: last.savedAt } : null);
    });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (needPassword) passwordBox.current?.focus();
  }, [needPassword, error]);

  // The chosen file (or pasted text) has a saved review: offer to resume it.
  useEffect(() => {
    let live = true;
    void fingerprintOf(file, text).then((f) => {
      if (!live) return;
      setFp(f);
      const s = store();
      setOffer(f && s ? loadDraft(s, f) : null);
    });
    return () => {
      live = false;
    };
  }, [file, text]);

  // Keep the review on this device while it is open. Never the PDF password: the draft has no place for it.
  function flushDraft() {
    const s = store();
    if (s && latestDraft.current) saveDraft(s, latestDraft.current);
  }
  useEffect(() => {
    if (!preview || result || !fp) {
      latestDraft.current = null;
      return;
    }
    latestDraft.current = {
      v: 2,
      fp,
      savedAt: new Date().toISOString(),
      fileName: file?.name ?? null,
      accountId: preview.account.id,
      startDate,
      setOpening,
      // The saved review knows three filters; "new" is kept as "all".
      filter: filter === "new" ? "all" : filter,
      preview: { ...preview, rows: [] },
      rows: rows as unknown as Record<string, unknown>[],
    };
    const t = setTimeout(flushDraft, 400);
    return () => clearTimeout(t);
  }, [preview, result, fp, rows, filter, setOpening, startDate, file]);
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") flushDraft();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flushDraft);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flushDraft);
    };
  }, []);

  function resume(d: Draft) {
    const saved = d.rows as unknown as EditRow[];
    setPreview({ ...(d.preview as unknown as PreviewOk), rows: saved });
    setRows(saved.map((r) => ({ ...r, confirmed: r.confirmed ?? false, watch: r.watch ?? false })));
    setView(startView(saved, (d.preview as unknown as PreviewOk).books));
    setAccountId(d.accountId);
    setStartDate(d.startDate);
    setSetOpening(d.setOpening);
    setFilter(d.filter);
    setShown(PAGE);
    setManual({});
    setAck(false);
    setAckAccount(false);
    setError(null);
    setUnreachable(null);
    setOffer(null);
  }

  function startOver() {
    const s = store();
    if (s && fp) clearDraft(s, fp);
    setOffer(null);
    setUnfinished(null);
  }

  /** Back to choosing a file. The review stays saved on this device, so choosing the same file again resumes it. */
  function leaveReview() {
    setPreview(null);
    setRows([]);
    setError(null);
    setUnreachable(null);
    setNeedPassword(false);
    setPassword("");
    setMapping(null);
    setRemap(false);
    const s = store();
    setOffer(fp && s ? loadDraft(s, fp) : null);
  }

  async function read(overrides?: object, asAccount?: number) {
    setError(null);
    setUnreachable(null);
    setMapping(null);
    if (file && file.size > MAX_IMPORT_BYTES) {
      setError(IMPORT_TOO_LARGE);
      return;
    }
    // The account only changes once the re-read has worked: a failed one leaves the review (and where it commits) as it was.
    const forAccount = asAccount ?? accountId;
    const fd = new FormData();
    fd.set("accountId", String(forAccount));
    if (file) fd.set("file", file);
    if (text.trim()) fd.set("text", text);
    if (password) fd.set("password", password);
    if (startDate) fd.set("startDate", startDate);
    if (overrides) fd.set("overrides", JSON.stringify(overrides));
    start(async () => {
      let res: PreviewResult;
      try {
        res = await previewStatement(fd);
      } catch {
        setUnreachable({ kind: "read", overrides, asAccount });
        return;
      }
      if (!res.ok) {
        setError(res.error);
        setNeedPassword(!!res.needPassword);
        if (res.mapping) setMapping(res.mapping);
        return;
      }
      // Worked: the password was used once and is not kept, and nothing from an earlier attempt stays on screen.
      setNeedPassword(false);
      setPassword("");
      setError(null);
      setOffer(null);
      setRemap(false);
      setAccountId(res.account.id);
      setFp(await fingerprintOf(file, text));
      const edits = res.rows.map(toEdit);
      const flagged = new Set(res.check.mismatches);
      setPreview(res);
      setRows(edits);
      // A balance break is shown on its line, so it opens by line.
      setView(res.check.mismatches.length > 0 ? "line" : startView(edits, res.books));
      setFilter(edits.some((r) => rowNeedsLook(r, flagged)) || res.check.mismatches.length > 0 ? "attention" : "all");
      setShown(PAGE);
      setManual({});
      setSetOpening(res.account.existingEntries === 0 && res.openingBalance !== null);
      setAck(false);
      setAckAccount(false);
    });
  }

  const catsFor = (kind: ProposalKind) => categories.filter((c) => c.type === (kind === "income" ? "income" : "expense"));

  // The statement as the balance check sees it, with the repairs you made applied (see lib/import/repair.ts).
  const chain = useMemo<ChainRow[]>(
    () =>
      rows.map((r) => ({
        index: r.index,
        date: r.date,
        description: r.description,
        amount: r.amount,
        balance: r.balance,
        signedBy: r.signedBy,
        dropped: r.fix?.type === "skip",
        adjustFor: r.fix?.type === "adjust" ? r.fix.for : undefined,
      })),
    [rows],
  );
  const repaired = rows.some((r) => r.fix);
  // Untouched, the server's own check stands; once a repair is made the same check is run again on the repaired lines.
  const liveMismatches = useMemo(
    () => (preview && repaired && !preview.check.total ? chainMismatches(chain, preview.openingBalance) : (preview?.check.mismatches ?? [])),
    [preview, repaired, chain],
  );
  const mismatch = useMemo(() => new Set(liveMismatches), [liveMismatches]);
  // Each break in plain words, with the fixes that provably clear it.
  const breaks = useMemo(() => {
    if (!preview || preview.check.total || liveMismatches.length === 0) return [];
    const locked = new Set(rows.filter((r) => r.kind === "skip").map((r) => r.index));
    return breakDetails(chain, preview.openingBalance)
      .filter((d) => mismatch.has(d.index))
      .map((d) => ({ detail: d, fixes: repairCandidates(chain, preview.openingBalance, d.index, { locked }) }));
  }, [preview, chain, rows, liveMismatches, mismatch]);

  function patch(key: string, change: Partial<EditRow>) {
    setRows((current) => {
      let all = current;
      let target = all.find((r) => r.key === key);
      if (!target) return all;
      let next = change;
      // Switching on a line that stands for an entry says it is NOT that entry (nor are the other lines of that sum).
      if (change.kind && change.kind !== "skip" && canUnpair(target.proposal)) {
        all = unpair(all, target.proposal.match!.entryId);
        target = all.find((r) => r.key === key)!;
        // Choosing what was suggested keeps the suggested category.
        if (change.kind === target.proposal.kind) next = { kind: change.kind };
      }
      const merged: EditRow = { ...target, ...next, edited: true, confirmed: false, remember: next.remember ?? true };
      // Changing a line keeps it open, even if the change settles what was wrong with it.
      setManual((m) => ({ ...m, [key]: true }));
      if (next.kind === "transfer") merged.billId = null;
      if (next.kind && next.kind !== "income") merged.shareId = null; // a share payment is money in, nothing else
      // Carry the decision to the other untouched lines from the same payee going the same way, so one
      // correction fixes them all ("Starbucks" -> Eating Out, everywhere). Never a Skip: "this one is in my books
      // already" is about ONE line, and carrying it would leave real payments out without a word.
      const shared = next.kind === "skip" ? [] : (["kind", "categoryId", "transferAccountId", "item"] as const).filter((k) => k in next);
      const carried = Object.fromEntries(shared.map((k) => [k, merged[k]])) as Partial<EditRow>;
      merged.watch = watchAfterEdit(target, merged, mismatch);
      return all.map((r) => {
        if (r.key === key) return merged;
        const alike = shared.length > 0 && r.group === merged.group && !r.edited && !r.fix && r.proposal.source !== "duplicate" && r.kind !== "skip" && r.amount < 0 === merged.amount < 0;
        if (!alike) return r;
        const next = { ...r, ...carried };
        return { ...next, watch: watchAfterEdit(r, next, mismatch) };
      });
    });
  }

  /** One decision for every line of a payee (the "By payee" view). Each line is then your choice, flagged like any edit until confirmed. */
  function patchGroup(gkey: string, change: Partial<EditRow>) {
    setRows((all) =>
      all.map((r) => {
        if (payeeKey(r) !== gkey || !takesPayeeDecision(r)) return r;
        const merged: EditRow = { ...r, ...change, edited: true, confirmed: false, remember: true };
        if (change.kind === "transfer") merged.billId = null;
        if (change.kind && change.kind !== "income") merged.shareId = null;
        merged.watch = watchAfterEdit(r, merged, mismatch);
        return merged;
      }),
    );
  }

  const keep = (r: EditRow): AppliedFix["was"] => ({ amount: r.amount, balance: r.balance, kind: r.kind, categoryId: r.categoryId, proposal: r.proposal, signedBy: r.signedBy });

  /** Apply one repair of a balance break. Every one can be undone, and the check is run again on the repaired lines. */
  function repair(fix: Fix) {
    setRows((all) => {
      const at = all.findIndex((r) => r.index === fix.index);
      if (at < 0) return all;
      const r = all[at];
      const was = keep(r);
      const flagged = { edited: true, confirmed: false, watch: true };
      setManual((m) => ({ ...m, [r.key]: true }));
      if (fix.kind === "balance") return all.map((x, i) => (i === at ? { ...x, balance: fix.to, fix: { type: "balance" as const, was } } : x));
      if (fix.kind === "amount") {
        // A line that changes direction changes what it is (spending <-> income); its category is then to be chosen again.
        const turned = r.amount < 0 !== fix.to < 0 && (r.kind === "expense" || r.kind === "income");
        const next: EditRow = {
          ...r,
          ...flagged,
          amount: fix.to,
          signedBy: "balance",
          kind: turned ? (fix.to < 0 ? "expense" : "income") : r.kind,
          categoryId: turned ? null : r.categoryId,
          shareId: turned && fix.to < 0 ? null : r.shareId,
          fix: { type: "amount", was },
        };
        return all.map((x, i) => (i === at ? next : x));
      }
      if (fix.kind === "skip") {
        const next: EditRow = { ...r, ...flagged, kind: "skip", categoryId: null, proposal: { ...r.proposal, source: "default", reason: "Left out so the balance adds up (your choice)" }, fix: { type: "skip", was } };
        return all.map((x, i) => (i === at ? next : x));
      }
      // A balancing line: its own entry, before the break, with a category to choose (Miscellaneous / Other income when they exist).
      const kind: ProposalKind = fix.amount < 0 ? "expense" : "income";
      const category = categories.find((c) => c.name === (kind === "expense" ? "Miscellaneous" : "Other Income") && c.type === (kind === "expense" ? "expense" : "income"));
      const line: EditRow = {
        index: -(fix.index + 1),
        date: r.date,
        description: "Balancing adjustment",
        amount: fix.amount,
        balance: null,
        signedBy: "guess",
        key: `adjust-${fix.index}`,
        group: `adjust-${fix.index}`,
        proposal: { kind, categoryId: category?.id ?? null, item: "Balancing adjustment", billId: null, shareId: null, transferAccountId: null, source: "default", confidence: "low", reason: "A balancing line you added" },
        kind,
        categoryId: category?.id ?? null,
        item: "Balancing adjustment",
        billId: null,
        shareId: null,
        transferAccountId: null,
        remember: false,
        ...flagged,
        fix: { type: "adjust", for: fix.index, was: keep(r) },
      };
      return [...all.slice(0, at), line, ...all.slice(at)];
    });
  }

  function undoRepair(key: string) {
    setRows((all) => {
      const r = all.find((x) => x.key === key);
      if (!r?.fix) return all;
      if (r.fix.type === "adjust") return all.filter((x) => x.key !== key);
      const { was } = r.fix;
      return all.map((x) => (x.key === key ? { ...x, ...was, fix: null } : x));
    });
  }

  const problems = useMemo(() => {
    const bad = new Set<string>();
    for (const r of rows) {
      if (rowIncomplete(r)) bad.add(r.key);
    }
    return bad;
  }, [rows]);

  const needsLook = (r: EditRow) => rowNeedsLook(r, mismatch);
  // ONE count, used by the summary line and the tab alike.
  const lookCount = rows.filter(needsLook).length;
  const visible = rows.filter((r) => (filter === "all" ? true : filter === "skipped" ? r.kind === "skip" : filter === "new" ? r.kind !== "skip" : needsLook(r)));
  const toImport = rows.filter((r) => r.kind !== "skip");

  // Where these choices leave the account, against the bank's own balance on the statement's last day.
  const tally = preview?.tally ?? null;
  const openingChange = preview && setOpening && preview.openingBalance !== null && preview.account.existingEntries === 0 ? preview.openingBalance - preview.account.openingBalance : 0;
  const after = tally ? booksAfter(tally, rows, openingChange) : null;
  const apart = tally && after !== null ? after - tally.bank : null;

  const same = (entryId: number) => setRows((all) => confirmPair(all, entryId));
  const notSame = (entryId: number) => setRows((all) => unpair(all, entryId));

  /** Leaving "Needs a look" counts the lines you changed as looked at. */
  function chooseFilter(f: Filter) {
    if (filter === "attention" && f !== "attention") setRows(confirmEdited);
    setFilter(f);
    setShown(PAGE);
  }

  function save() {
    if (!preview) return;
    setError(null);
    setUnreachable(null);
    start(async () => {
      let res: CommitResult;
      try {
        res = await commitImport({
          // The account the review was READ for, which is what its duplicates and transfers were worked out against.
          accountId: preview.account.id,
          setOpeningBalance: setOpening && preview.openingBalance !== null ? preview.openingBalance : null,
          rows: rows.map((r) => ({
            key: r.key,
            date: r.date,
            amount: r.amount,
            description: r.description,
            kind: r.kind,
            categoryId: r.kind === "transfer" || r.kind === "skip" ? null : r.categoryId,
            item: r.item,
            billId: r.kind === "expense" ? r.billId : null,
            shareId: r.kind === "income" ? r.shareId : null,
            transferAccountId: r.kind === "transfer" ? r.transferAccountId : null,
            remember: r.remember && r.kind !== "skip",
          })),
        });
      } catch {
        // The review is untouched. Sending again is safe: the PC skips anything it already saved.
        setUnreachable({ kind: "save" });
        return;
      }
      if (res.ok) {
        latestDraft.current = null;
        const s = store();
        if (s && fp) clearDraft(s, fp);
        setUndone(false);
        setResult(res);
      } else setError(res.error);
    });
  }

  function tryAgain() {
    if (!unreachable) return;
    if (unreachable.kind === "save") save();
    else void read(unreachable.overrides, unreachable.asAccount);
  }

  const unreachableBanner = unreachable && (
    <div role="alert" className="banner banner-danger flex-col items-stretch gap-2">
      <p className="flex gap-2 font-black leading-snug">
        <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden />
        {preview ? "Couldn't reach your PC. Nothing was imported, your review is kept." : "Couldn't reach your PC. Nothing was imported, your file and choices are kept."}
      </p>
      <button type="button" className="btn self-start" disabled={pending} onClick={tryAgain}>
        {pending && <Loader2 size={16} strokeWidth={3} className="animate-spin" aria-hidden />} Try again
      </button>
    </div>
  );

  /**
   * The page around every phase: the one <h1>, the three steps (a non-interactive control: the current one is marked
   * `aria-current="step"`) and a single column no wider than 720 px. A plain function, not a component, so the phases keep
   * their state when the step changes.
   */
  const STEPS = ["File", "Review", "Done"];
  const page = (step: 1 | 2 | 3, body: ReactNode) => (
    <div className="space-y-4 md:space-y-5">
      <PageHeader title="Import" back={BACK_TO_MORE} />
      <div className="max-w-[45rem] space-y-3 md:space-y-4">
        <ol className="seg" aria-label="Steps">
          {STEPS.map((label, i) => (
            <li key={label} className={`seg-item ${i + 1 === step ? "on" : ""}`} aria-current={i + 1 === step ? "step" : undefined}>
              {i + 1} {label}
            </li>
          ))}
        </ol>
        {body}
      </div>
    </div>
  );

  // ---------------------------------------------------------------- done
  if (result) {
    // The statement just imported stays in `preview` until "Import another", so the finish can say where the account now stands.
    const ran = preview;
    const ranTotal = ran?.check.total ?? null;
    // After a repair the statement no longer "matches the bank" by itself, so nothing is claimed either way.
    const matches = ran ? (ranTotal ? ranTotal.ok : repaired ? null : ran.check.checked > 0 ? ran.check.mismatches.length === 0 : null) : null;
    const opening = ran ? (ran.openingBalance ?? ranTotal?.opening ?? null) : null;
    const closing = ran ? (ran.closingBalance ?? ranTotal?.closing ?? null) : null;
    const range = ran?.dateRange;
    // The lines just imported, in Activity: this account and the statement's own dates.
    const activityHref = ran ? `/transactions?month=all&account=${ran.account.id}${range ? `&from=${range.from}&to=${range.to}` : ""}` : "/transactions?month=all";
    const notes = [
      result.skipped > 0 ? `${result.skipped} ${result.skipped === 1 ? "line was" : "lines were"} skipped (already recorded, or skipped by you).` : "",
      result.transfers > 0 ? `${result.transfers} of the entries ${result.transfers === 1 ? "is a transfer" : "are transfers"} (not counted as spending).` : "",
      result.rulesSaved > 0 ? `${result.rulesSaved} rule${result.rulesSaved === 1 ? " was" : "s were"} remembered, so similar lines are sorted for you next time.` : "",
      result.openingSet ? `${account?.name}'s starting balance was set so the app matches your bank.` : "",
    ].filter(Boolean);
    const another = () => {
      setResult(null);
      setPreview(null);
      setRows([]);
      setFile(null);
      setText("");
      setPassword("");
      setError(null);
      setUnreachable(null);
      setNeedPassword(false);
      setMapping(null);
      setOffer(null);
    };
    return page(
      3,
      <div className="card space-y-4">
        <div className="space-y-2 text-center">
          <span className="mx-auto grid size-12 place-items-center rounded-full tag-good">
            <CheckCircle2 size={24} aria-hidden />
          </span>
          <h2 role="status" className="font-display text-xl font-semibold leading-tight">
            {result.imported} {result.imported === 1 ? "entry" : "entries"} imported
          </h2>
          {notes.length > 0 && <p className="sub leading-relaxed">{notes.join(" ")}</p>}
        </div>

        {(opening !== null || closing !== null || matches !== null) && (
          <div className="rows">
            {opening !== null && (
              <div className="flex min-h-12 items-center justify-between gap-3 text-[13px] font-bold">
                <span>Opening balance</span>
                <span className="num font-black">{formatRM(opening)}</span>
              </div>
            )}
            {closing !== null && (
              <div className="flex min-h-12 items-center justify-between gap-3 text-[13px] font-bold">
                <span>Closing balance</span>
                <span className="num font-black">{formatRM(closing)}</span>
              </div>
            )}
            {apart !== null && !undone && (
              <div className="flex min-h-12 items-center justify-between gap-3 text-[13px] font-bold">
                <span>Your books against the bank, {dayLabel(tally!.date)}</span>
                <span className={`pill ${apart === 0 ? "tag-good" : "tag-warn"}`}>
                  {apart === 0 ? <Check size={12} strokeWidth={3} aria-hidden /> : <AlertTriangle size={12} aria-hidden />}
                  {apart === 0 ? "Ties" : `${formatRM(Math.abs(apart))} ${apart > 0 ? "above" : "below"}`}
                </span>
              </div>
            )}
            {matches !== null && (
              <div className="flex min-h-12 items-center justify-between gap-3 text-[13px] font-bold">
                <span>Statement lines add up</span>
                <span className={`pill ${matches ? "tag-good" : "tag-warn"}`}>
                  {matches ? <Check size={12} strokeWidth={3} aria-hidden /> : <AlertTriangle size={12} aria-hidden />}
                  {matches ? "Yes" : "No, you chose to import anyway"}
                </span>
              </div>
            )}
          </div>
        )}

        <div className="flex flex-col gap-2">
          <Link href={activityHref} className="btn-primary w-full">
            See in Activity <ArrowRight size={16} strokeWidth={2.5} aria-hidden />
          </Link>
          {/* Leaving this screen drops the Undo button (it stays in Settings), so a stray tap is asked about first. */}
          {result.batchId && !undone ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                another();
              }}
            >
              <ConfirmSubmit
                trigger="Import another"
                triggerClassName="btn w-full"
                tone="neutral"
                title="Import another statement?"
                body="This one is saved. If you change your mind, you can still undo it from Settings, under Appearance & data."
                confirmLabel="Import another"
                cancelLabel="Stay here"
              />
            </form>
          ) : (
            <button type="button" className="btn w-full" onClick={another}>
              Import another
            </button>
          )}
          <Link href="/plan" className="btn w-full">
            See your plan
          </Link>
        </div>
        {result.batchId && <UndoImport batchId={result.batchId} count={result.imported} accountName={account?.name ?? "this account"} onUndone={() => setUndone(true)} />}
      </div>,
    );
  }

  // ---------------------------------------------------------------- upload
  if (!preview) {
    return page(
      1,
      <>
        <form
          className="card space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void read();
          }}
        >
          <div>
            <label className="label" htmlFor="imp-account">
              Account
            </label>
            <select id="imp-account" className="input" value={accountId} onChange={(e) => setAccountId(Number(e.target.value))}>
              {statementAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                  {a.purpose ? ` (${a.purpose === "spending" ? "main" : a.purpose})` : ""}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="sr-only" htmlFor="imp-file">
              Statement file (PDF or CSV)
            </label>
            {/* The real file input sits invisibly over the whole zone: a tap opens the picker and a file dropped on it is taken. */}
            <div className="relative rounded-[20px] border-2 border-dashed border-line bg-background px-4 py-7 text-center transition hover:border-accent-strong has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent-strong">
              <div className="mx-auto mb-2.5 grid size-12 place-items-center rounded-full bg-accent-soft text-accent-strong">
                {file ? <FileText size={22} aria-hidden /> : <Upload size={22} aria-hidden />}
              </div>
              <p className="truncate text-[13px] font-extrabold">{file ? file.name : "Choose a PDF or CSV"}</p>
              <p className="sub mt-0.5 !text-[11px]">{file ? "Tap to choose a different file" : "or drop it here"}</p>
              <input id="imp-file" type="file" accept=".pdf,.csv,.txt,application/pdf,text/csv" className="absolute inset-0 size-full cursor-pointer opacity-0" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            </div>
            {offer ? (
              <div className="banner banner-warn mt-2 flex-col items-stretch gap-2">
                <p className="font-black leading-snug">You already started reviewing this statement.</p>
                <p className="text-xs font-semibold leading-snug">
                  {offer.rows.length} lines, saved on this device {new Date(offer.savedAt).toLocaleString("en-MY", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}. Your changes are kept.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="btn-primary" onClick={() => resume(offer)}>
                    Resume your last review
                  </button>
                  <button type="button" className="btn" onClick={startOver}>
                    Start over
                  </button>
                </div>
              </div>
            ) : (
              unfinished && (
                <p className="sub mt-2 !text-xs">
                  You have an unfinished review{unfinished.fileName ? ` of ${unfinished.fileName}` : ""}. Choose the same statement again to pick up where you left off.
                </p>
              )
            )}
            <p className="mt-2 flex items-center gap-1.5 text-[11px] font-bold text-muted">
              <Lock size={12} aria-hidden /> Read by your own PC and never sent to any outside service. From a phone, the file travels to your PC.
            </p>
          </div>

          {needPassword && (
            <div>
              <label className="label" htmlFor="imp-pw">
                PDF password (this one is protected)
              </label>
              <input id="imp-pw" ref={passwordBox} type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Not saved" className="input" />
            </div>
          )}

          <div>
            <label className="label" htmlFor="imp-start">
              Only from this date (optional)
            </label>
            <input id="imp-start" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="input md:max-w-xs" />
            <p className="mt-1.5 text-[11px] font-semibold leading-snug text-muted">
              Use the same date for every statement and both banks (say 1 Jan). Banks cut their statements on different days, so without this, transfers between your two accounts get
              counted before the other account&apos;s history begins.
            </p>
          </div>

          <details>
            <summary className="inline-flex min-h-11 cursor-pointer list-none items-center text-xs font-extrabold text-accent-strong [&::-webkit-details-marker]:hidden">
              Or paste the statement text instead
            </summary>
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={6} placeholder="Select all in your PDF viewer, copy, and paste here…" className="input mt-2 font-mono text-xs" />
          </details>

          {error && (
            <p role="alert" className="banner banner-danger leading-snug">
              <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden /> {error}
            </p>
          )}
          {unreachableBanner}

          <button type="submit" className="btn-primary w-full" disabled={pending || (!file && !text.trim())}>
            {pending ? (
              <>
                <Loader2 size={16} strokeWidth={3} className="animate-spin motion-reduce:animate-none" aria-hidden /> Reading the statement…
              </>
            ) : (
              <>
                Read statement <ArrowRight size={16} strokeWidth={2.5} aria-hidden />
              </>
            )}
          </button>
        </form>

        {mapping && (
          <div className="card space-y-3">
            <h2 className="h2">Tell me which column is which</h2>
            <ColumnMapper sample={mapping.sample} busy={pending} onApply={(o) => void read(o)} />
          </div>
        )}

        <p className="banner banner-info">
          <Lock aria-hidden />
          <span className="min-w-0">Everything is read on your PC. A PDF password is used once and never kept.</span>
        </p>

        <details className="card group">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 [&::-webkit-details-marker]:hidden">
            <span className="h2">How this works</span>
            <ChevronDown size={16} strokeWidth={2.5} className="shrink-0 text-muted transition group-open:rotate-180" aria-hidden />
          </summary>
          <div className="mt-3 space-y-4">
            <p className="sub leading-relaxed">
              Bring in past months in minutes instead of typing them. I&apos;ll sort what I recognise (bills, petrol, subscriptions, ATM withdrawals) and ask only about the rest.
            </p>
            <ol className="space-y-1.5 text-xs font-semibold leading-relaxed text-muted">
              <li>1. Lines already in your books are skipped. If several lines add up to one entry you typed, you&apos;re asked to check it.</li>
              <li>2. Card holds and reversed transfers cancel out.</li>
              <li>3. You review every new line before anything is saved.</li>
            </ol>
            <div>
              <h3 className="mb-2 text-[13px] font-extrabold">Where to get the file</h3>
              <ul className="list-disc space-y-1.5 pl-4 text-xs font-semibold leading-relaxed text-muted">
                <li><strong className="font-extrabold text-foreground">Maybank:</strong> the monthly PDF e-statement. <strong className="font-extrabold text-foreground">CIMB:</strong> the e-statement PDF, the Transaction History <strong className="font-extrabold text-foreground">CSV</strong>, or the Transaction History page printed to PDF for a month.</li>
                <li><strong className="font-extrabold text-foreground">Touch &lsquo;n Go eWallet:</strong> the &ldquo;TNG WALLET TRANSACTION HISTORY&rdquo; PDF the app e-mails you. Choose your e-Wallet account. Your top-ups from the bank are recognised as already recorded; what you spent and what you earned on GO+ is added.</li>
                <li>Bank PDFs are often password-protected. Enter the password when asked; it is used once and never stored.</li>
                <li>Import oldest first, and your <strong className="font-extrabold text-foreground">spending account before your savings account</strong>, so transfers between them are recognised once. Import your banks before an e-wallet&apos;s history for the same reason. Tick &ldquo;set the starting balance&rdquo; only on the earliest statement of each account.</li>
                <li>The app checks every line against the bank&apos;s own running balance, so a misread can&apos;t slip through quietly. (A wallet history prints no running balance, so the whole statement is checked against its closing balance instead.)</li>
              </ul>
            </div>
          </div>
        </details>
      </>,
    );
  }

  // ---------------------------------------------------------------- review
  const { stats } = preview;
  // The server's check, with the breaks that are still open after your repairs.
  const check = { ...preview.check, mismatches: liveMismatches };
  const madeFixes = rows.filter((r) => r.fix);
  // A statement with no running balance (a wallet history) is checked as a whole: where it started + its lines = where it ended.
  const total = check.total;
  const allGood = total ? total.ok : check.mismatches.length === 0 && check.checked > 0;
  const balanceTone: Exclude<Tone, "accent"> = allGood ? "good" : check.mismatches.length ? "danger" : "warn";
  const balanceMessage = total
    ? total.ok
      ? `These lines take the account from ${formatRM(total.opening)} to ${formatRM(total.closing)}, exactly where the statement says it ended.`
      : "These lines don't reach the statement's closing balance - see below."
    : allGood
      ? `Every line adds up to the bank's running balance (${check.matched} of ${check.checked} checked).`
      : check.checked === 0
        ? "This statement has no running balance to check against, so please look over the amounts and directions yourself."
        : `${check.mismatches.length} line${check.mismatches.length === 1 ? "" : "s"} don't add up to the bank's running balance - they're marked below.`;

  // Where the lines take the account from and to, when the statement says both: the board's "They take Maybank from RM a to RM b".
  const fromBalance = total?.opening ?? preview.openingBalance;
  const toBalance = total?.closing ?? preview.closingBalance;
  const twin = preview.accountCheck?.looksLike ?? null;
  const skippedCount = rows.filter((r) => r.kind === "skip").length;
  const filters: { f: Filter; label: string; tone: string }[] = [
    { f: "new", label: `${toImport.length} new`, tone: "tag-good" },
    { f: "skipped", label: `${skippedCount} skipped`, tone: "tag-info" },
    { f: "attention", label: `${lookCount} need${lookCount === 1 ? "s" : ""} a look`, tone: "tag-warn" },
    { f: "all", label: `All ${rows.length}`, tone: "bg-card-subtle text-foreground" },
  ];

  // "By payee": the visible lines grouped, so one decision covers every line of a payee.
  const groups = view === "payee" ? groupByPayee(visible) : [];
  const listLength = view === "payee" ? groups.length : visible.length;

  /** One payee: a row (name, count, total, category) that opens to the decision for all its lines and then the lines themselves. */
  const renderGroup = (g: PayeeGroup<EditRow>) => {
    const open = openGroups[g.key] ?? false;
    const needs = g.rows.some((r) => needsLook(r) || mismatch.has(r.index) || problems.has(r.key));
    const editable = g.editable.length;
    // Lines the decision would reach that the current filter hides (it reaches every line of the payee, not only the ones shown).
    const reach = rows.filter((r) => payeeKey(r) === g.key && takesPayeeDecision(r)).length;
    const onlyKind = g.kind !== "mixed" && g.kind !== null ? g.kind : null;
    const category = typeof g.categoryId === "number" ? categories.find((c) => c.id === g.categoryId)?.name : null;
    const other = typeof g.transferAccountId === "number" ? accounts.find((a) => a.id === g.transferAccountId)?.name : null;
    const caption =
      editable === 0
        ? (g.rows[0].proposal.reason ?? "Already settled")
        : g.kind === "mixed"
          ? "Different per line"
          : g.kind === "skip"
            ? "Skip"
            : g.kind === "transfer"
              ? other
                ? `Transfer ${g.total < 0 ? "to" : "from"} ${other}`
                : g.transferAccountId === "mixed"
                  ? "Different accounts"
                  : "Transfer: pick the other account"
              : g.categoryId === "mixed"
                ? "Different per line"
                : (category ?? "Pick a category");
    const down = g.total < 0;
    return (
      <li key={g.key} className={`min-w-0 ${needs ? "shadow-[inset_3px_0_0_var(--warn)]" : ""}`}>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpenGroups((m) => ({ ...m, [g.key]: !open }))}
          className="flex min-h-14 w-full items-center gap-3 py-2 text-left"
        >
          <span className="min-w-0 flex-1">
            <span className="block break-words text-[13px] font-extrabold">{g.label}</span>
            <span className="sub block !text-[11px]">
              {g.rows.length} {g.rows.length === 1 ? "line" : "lines"} · {caption}
              {needs ? " · needs a look" : ""}
            </span>
          </span>
          <span className={`num shrink-0 text-[13px] font-black ${g.kind === "transfer" || g.kind === "skip" ? "text-muted" : !down ? "text-income" : ""}`}>
            {down ? "−" : "+"}
            {formatRM(Math.abs(g.total))}
          </span>
          <ChevronDown size={16} strokeWidth={2.4} className={`shrink-0 text-muted transition ${open ? "rotate-180" : ""}`} aria-hidden />
        </button>
        {open && (
          <div className="space-y-2.5 pb-3.5">
            {editable > 0 ? (
              <>
                <p className="sub !text-[11px]">
                  What you choose here applies to {reach === 1 ? "this payee's one line" : `all ${reach} lines of this payee`}
                  {reach > g.rows.length ? `, including ${reach - g.rows.length} not shown by this filter` : ""}.
                </p>
                <div className="grid grid-cols-5 gap-2 md:grid-cols-4">
                  <select
                    aria-label={`What is ${g.label}?`}
                    className="input col-span-2 py-2 md:col-span-1"
                    value={g.kind === "mixed" || g.kind === null ? "" : g.kind}
                    onChange={(e) => patchGroup(g.key, { kind: e.target.value as ProposalKind, categoryId: null })}
                  >
                    {g.kind === "mixed" && (
                      <option value="" disabled>
                        Different per line
                      </option>
                    )}
                    {(Object.keys(KIND_LABEL) as ProposalKind[]).map((k) => (
                      <option key={k} value={k}>
                        {KIND_LABEL[k]}
                      </option>
                    ))}
                  </select>
                  {onlyKind === "transfer" ? (
                    <select
                      aria-label={`Other account for ${g.label}`}
                      className="input col-span-3 py-2 md:col-span-2"
                      value={typeof g.transferAccountId === "number" ? g.transferAccountId : ""}
                      onChange={(e) => patchGroup(g.key, { transferAccountId: Number(e.target.value) || null })}
                    >
                      <option value="">{down ? "Went to which account?" : "Came from which account?"}</option>
                      {accounts.filter((a) => a.id !== accountId).map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                  ) : onlyKind === "expense" || onlyKind === "income" ? (
                    <select
                      aria-label={`Category for ${g.label}`}
                      className="input col-span-3 py-2 md:col-span-2"
                      value={typeof g.categoryId === "number" ? g.categoryId : ""}
                      onChange={(e) => patchGroup(g.key, { categoryId: Number(e.target.value) || null })}
                    >
                      <option value="">{g.categoryId === "mixed" ? "Different per line: choose one…" : "Choose a category…"}</option>
                      {catsFor(onlyKind).map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <p className="col-span-3 self-center text-xs font-bold leading-snug text-muted md:col-span-2">{onlyKind === "skip" ? "These lines will not be imported." : "Choose what these are first."}</p>
                  )}
                  {onlyKind !== "skip" && (
                    <input
                      aria-label={`Item for ${g.label}`}
                      className="input col-span-5 py-2 md:col-span-1"
                      value={g.item === "mixed" ? "" : g.item}
                      maxLength={120}
                      placeholder={g.item === "mixed" ? "Different per line" : "Item"}
                      onChange={(e) => patchGroup(g.key, { item: e.target.value })}
                    />
                  )}
                </div>
              </>
            ) : (
              <p className="sub !text-[11px]">
                {g.rows.some(needsLook) ? "These may already be in your books. Open a line to say, or use Side by side." : "These lines are already settled (recorded before, or cancelling out), so there is nothing to decide."}
              </p>
            )}
            <ul className="rows">{g.rows.map((r) => renderLine(r))}</ul>
          </div>
        )}
      </li>
    );
  };

  /** One line of the review: compact until tapped; one that needs a look opens by itself. `extra` goes under it. */
  const renderLine = (r: EditRow, extra?: ReactNode) => {
            const off = mismatch.has(r.index);
            const look = needsLook(r) || off || problems.has(r.key);
            const expanded = manual[r.key] ?? look;
            const category = r.categoryId ? categories.find((c) => c.id === r.categoryId)?.name : null;
            const other = r.transferAccountId ? accounts.find((a) => a.id === r.transferAccountId)?.name : null;
            const origin = r.edited ? " · your choice" : r.proposal.source === "rule" || r.proposal.source === "history" ? " · learned from you" : "";
            const caption =
              r.kind === "skip"
                ? r.proposal.reason
                : r.kind === "transfer"
                  ? other
                    ? `Transfer ${r.amount < 0 ? "to" : "from"} ${other}${origin}`
                    : "Transfer: pick the other account"
                  : category
                    ? `${category}${origin}`
                    : "Pick a category";
            return (
              <li key={r.key} className={`min-w-0 ${r.kind === "skip" ? "opacity-70" : ""} ${off ? "shadow-[inset_3px_0_0_var(--danger)]" : look ? "shadow-[inset_3px_0_0_var(--warn)]" : ""}`}>
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => setManual((m) => ({ ...m, [r.key]: !expanded }))}
                  className="flex min-h-14 w-full items-center gap-3 py-2 text-left"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-[13px] font-extrabold">{r.description}</span>
                    <span className="sub block !text-[11px]">
                      {dayLabel(r.date)} · {caption}
                    </span>
                  </span>
                  <span className={`num shrink-0 text-[13px] font-black ${r.kind === "transfer" || r.kind === "skip" ? "text-muted" : r.amount > 0 ? "text-income" : ""}`}>
                    {r.amount > 0 ? "+" : "−"}
                    {formatRM(Math.abs(r.amount))}
                  </span>
                  <ChevronDown size={16} strokeWidth={2.4} className={`shrink-0 text-muted transition ${expanded ? "rotate-180" : ""}`} aria-hidden />
                </button>

                {expanded && (
                  <div className="pb-3.5">
                    <div className="grid grid-cols-5 gap-2 md:grid-cols-4">
                      <select aria-label="What is this?" className="input col-span-2 py-2 md:col-span-1" value={r.kind} onChange={(e) => patch(r.key, { kind: e.target.value as ProposalKind, categoryId: null })}>
                        {(Object.keys(KIND_LABEL) as ProposalKind[]).map((k) => (
                          <option key={k} value={k}>
                            {KIND_LABEL[k]}
                          </option>
                        ))}
                      </select>
                      {r.kind === "transfer" ? (
                        <select aria-label="Other account" className="input col-span-3 py-2 md:col-span-2" value={r.transferAccountId ?? ""} onChange={(e) => patch(r.key, { transferAccountId: Number(e.target.value) || null })}>
                          <option value="">{r.amount < 0 ? "Went to which account?" : "Came from which account?"}</option>
                          {accounts.filter((a) => a.id !== accountId).map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name}
                            </option>
                          ))}
                        </select>
                      ) : r.kind !== "skip" ? (
                        <select aria-label="Category" className="input col-span-3 py-2 md:col-span-2" value={r.categoryId ?? ""} onChange={(e) => patch(r.key, { categoryId: Number(e.target.value) || null })}>
                          <option value="">Choose a category…</option>
                          {catsFor(r.kind).map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <p className="col-span-3 self-center text-xs font-bold leading-snug text-muted md:col-span-3">
                          {r.proposal.reason}
                          {r.proposal.match ? (
                            <>
                              {" "}
                              <Link href={`/transactions/${r.proposal.match.entryId}`} target="_blank" rel="noopener" className="inline-flex min-h-11 items-center font-extrabold text-accent-strong underline">
                                See that entry (opens in a new tab)
                              </Link>
                            </>
                          ) : null}
                        </p>
                      )}
                      {r.kind !== "skip" && <input aria-label="Item" className="input col-span-5 py-2 md:col-span-1" value={r.item} maxLength={120} onChange={(e) => patch(r.key, { item: e.target.value })} placeholder="Item" />}
                    </div>

                    {r.kind !== "skip" && (
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        {r.billId && (
                          <span className="pill tag-info max-w-full">
                            <span className="min-w-0 truncate">Bill: {bills.find((b) => b.id === r.billId)?.name}</span>
                            <button type="button" aria-label="Unlink from bill" className="-my-1 -mr-1.5 grid size-6 shrink-0 place-items-center rounded-full hover:bg-card/50" onClick={() => patch(r.key, { billId: null, remember: r.remember })}>
                              <X size={12} aria-hidden />
                            </button>
                          </span>
                        )}
                        {r.shareId && r.kind === "income" && (
                          <span className="pill tag-info max-w-full">
                            <span className="min-w-0 truncate">Shared bill: {shares.find((s) => s.id === r.shareId)?.label}</span>
                            <button type="button" aria-label="Don't count it towards that person" className="-my-1 -mr-1.5 grid size-6 shrink-0 place-items-center rounded-full hover:bg-card/50" onClick={() => patch(r.key, { shareId: null, remember: r.remember })}>
                              <X size={12} aria-hidden />
                            </button>
                          </span>
                        )}
                        <Status tone={r.edited ? "accent" : r.proposal.confidence === "low" ? "warn" : "good"}>{r.edited ? "Your choice" : r.proposal.reason}</Status>
                        {r.signedBy === "guess" && <Status tone="warn">Direction guessed: check it</Status>}
                        {off && <Status tone="danger">Doesn&apos;t add up to the running balance</Status>}
                        {problems.has(r.key) && <Status tone="warn">{r.kind === "transfer" ? "Pick the other account" : "Pick a category"}</Status>}
                      </div>
                    )}

                    {r.kind !== "skip" && r.edited && (
                      <label className="mt-1 flex min-h-11 items-center gap-2 text-[11px] font-bold text-muted">
                        <input type="checkbox" checked={r.remember} onChange={(e) => setRows((all) => all.map((x) => (x.key === r.key ? { ...x, remember: e.target.checked } : x)))} className="size-4 shrink-0 accent-accent-strong" />
                        Remember for next time
                      </label>
                    )}

                    {/* A flagged line stays here after you change it, until you say it is right (or leave the tab). Lines that don't add up are cleared by the tick below instead. */}
                    {needsLook(r) &&
                      !off &&
                      !problems.has(r.key) &&
                      (r.kind === "skip" && r.proposal.match ? (
                        // Part of a sum: the answer is for all of its lines at once.
                        <div className="mt-2 flex flex-wrap gap-2">
                          <button type="button" className="btn-primary" onClick={() => same(r.proposal.match!.entryId)}>
                            <Check size={14} strokeWidth={3} aria-hidden /> Same payment
                          </button>
                          <button type="button" className="btn" onClick={() => notSame(r.proposal.match!.entryId)}>
                            Not the same: import
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="btn mt-2 w-full md:w-auto"
                          onClick={() => {
                            setRows((all) => all.map((x) => (x.key === r.key ? { ...x, confirmed: true } : x)));
                            setManual((m) => ({ ...m, [r.key]: false }));
                          }}
                        >
                          <Check size={14} strokeWidth={3} aria-hidden /> Looks right
                        </button>
                      ))}
                  </div>
                )}
                {extra}
              </li>
            );
  };

  const unsure = pairsOf(rows, preview.books).filter((p) => p.unsure).length;
  // The part of any gap that was already there when the statement began (see the banner above).
  const startGap = preview.accountCheck ? preview.accountCheck.books - preview.accountCheck.statement : 0;

  return page(
    2,
    <>
      <section className="card space-y-3" aria-label="Summary">
        <div className="min-w-0">
          <p className="text-[13px] font-black">{preview.account.name}</p>
          <p className="sub !text-[11px]">
            {stats.total} lines
            {preview.dateRange && (
              <>
                {" "}
                · {dayLabel(preview.dateRange.from)} to {dayLabel(preview.dateRange.to)}
              </>
            )}
          </p>
          {rows.some((r) => r.edited || r.confirmed) ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                leaveReview();
              }}
            >
              <ConfirmSubmit
                trigger="← Choose a different file"
                triggerClassName="mt-1 inline-flex min-h-11 items-center text-xs font-extrabold text-accent-strong"
                title="Leave this review?"
                body="Your changes are saved on this device. Choose the same statement again and you can resume them, or start over."
                confirmLabel="Choose a different file"
                cancelLabel="Keep reviewing"
              />
            </form>
          ) : (
            <button type="button" className="mt-1 inline-flex min-h-11 items-center text-xs font-extrabold text-accent-strong" onClick={leaveReview}>
              ← Choose a different file
            </button>
          )}
        </div>

        {allGood ? (
          <p role="status" className="banner banner-good">
            <CheckCircle2 aria-hidden />
            <span className="min-w-0">
              <b>The lines add up.</b>{" "}
              {fromBalance !== null && toBalance !== null
                ? `They take ${preview.account.name} from ${formatRM(fromBalance)} to ${formatRM(toBalance)}.`
                : balanceMessage}
            </span>
          </p>
        ) : (
          <p role="status" className={BANNER[balanceTone]}>
            <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden />
            <span>{balanceMessage}</span>
          </p>
        )}
        {(breaks.length > 0 || madeFixes.length > 0) && (
          <div className="space-y-2.5" aria-label="Lines that don't add up">
            {breaks.slice(0, 5).map(({ detail: d, fixes }) => {
              const line = rows.find((r) => r.index === d.index);
              const n = d.index + 1;
              // Turning a line's direction is proven by the bank's balance, but on a TRANSFER it would reverse which account the money
              // left, so that one is never offered as a tap: check it against the statement instead.
              const safeFixes = fixes.filter((f) => !(f.kind === "amount" && line?.kind === "transfer" && line.amount < 0 !== f.to < 0));
              return (
                <div key={d.index} className="space-y-2.5 rounded-2xl bg-card-subtle p-3.5">
                  <p className="text-[13px] font-black">
                    Line {n}
                    {line ? ` · ${dayLabel(line.date)} · ${line.description}` : ""}
                  </p>
                  <p className="text-xs font-semibold leading-snug">{describeBreak(d, n)}</p>
                  {safeFixes.length === 0 ? (
                    <p className="sub !text-xs">There is no safe one-tap fix for this one. Check it against your statement, then tick &ldquo;import anyway&rdquo; below.</p>
                  ) : (
                    <ul className="space-y-2">
                      {safeFixes.map((f) => {
                        const { label, detail } = describeFix(f, n);
                        return (
                          <li key={f.kind} className="space-y-1">
                            {f.kind === "adjust" ? (
                              <form
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  repair(f);
                                }}
                              >
                                <ConfirmSubmit
                                  trigger={label}
                                  triggerClassName="btn w-full md:w-auto"
                                  title="Add a balancing line?"
                                  body={`${detail} It is saved with the rest of this import, and you can undo it here before then.`}
                                  confirmLabel="Add the line"
                                  cancelLabel="Not now"
                                  tone="neutral"
                                />
                              </form>
                            ) : (
                              <button type="button" className="btn w-full md:w-auto" onClick={() => repair(f)}>
                                {label}
                              </button>
                            )}
                            <p className="sub !text-[11px] leading-snug">{detail}</p>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              );
            })}
            {breaks.length > 5 && <p className="sub !text-xs">…and {breaks.length - 5} more. Fix these first; the rest are checked again after each fix.</p>}
            {madeFixes.length > 0 && (
              <ul className="rows" aria-label="Repairs you made">
                {madeFixes.map((r) => {
                  const n = r.fix!.type === "adjust" ? r.fix!.for! + 1 : r.index + 1;
                  const what =
                    r.fix!.type === "amount"
                      ? `Line ${n}: amount set to ${r.amount < 0 ? "−" : "+"}${formatRM(Math.abs(r.amount))}`
                      : r.fix!.type === "balance"
                        ? `Line ${n}: the bank's balance read as ${formatRM(r.balance ?? 0)}`
                        : r.fix!.type === "skip"
                          ? `Line ${n} left out`
                          : `Balancing line of ${r.amount < 0 ? "−" : "+"}${formatRM(Math.abs(r.amount))} added before line ${n}`;
                  return (
                    <li key={r.key} className="flex min-h-14 items-center justify-between gap-3 py-2">
                      <span className="min-w-0 text-xs font-bold leading-snug">{what}</span>
                      <button type="button" className="btn shrink-0" aria-label={`Undo: ${what}`} onClick={() => undoRepair(r.key)}>
                        Undo
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
        {preview.warnings.filter((w) => !/add up/.test(w)).map((w) => (
          <p key={w} className="banner banner-warn !text-xs">
            <AlertTriangle size={14} className="mt-px shrink-0" aria-hidden />
            <span>{w}</span>
          </p>
        ))}

        {preview.accountCheck && (
          <div role="alert" className="space-y-2.5">
            <p className={`banner ${twin ? "banner-danger" : "banner-warn"}`}>
              <AlertTriangle aria-hidden />
              <span className="min-w-0">
                <b>
                  {twin
                    ? `This looks like the ${twin.name} statement.`
                    : `This statement doesn't start where your books for ${preview.account.name} leave off.`}
                </b>{" "}
                {twin
                  ? `Its opening balance matches ${twin.name}'s books exactly, not ${preview.account.name}'s. Importing it here would file ${twin.name}'s transactions under ${preview.account.name}.`
                  : `On ${dayLabel(preview.accountCheck.date)} it starts ${formatRM(Math.abs(preview.accountCheck.statement - preview.accountCheck.books))} away from your entries. Either it belongs to a different account, or entries before this date are missing or wrong (a transfer to an account the app doesn't track, for example).`}
              </span>
            </p>
            <div className="rows">
              <div className="flex min-h-12 items-center justify-between gap-3 text-[13px] font-bold">
                <span>Statement opening</span>
                <span className="num font-black">{formatRM(preview.accountCheck.statement)}</span>
              </div>
              <div className="flex min-h-12 items-center justify-between gap-3 text-[13px] font-bold">
                <span>{preview.account.name} books</span>
                <span className="num font-black">{formatRM(preview.accountCheck.books)}</span>
              </div>
              {twin && (
                <div className="flex min-h-12 items-center justify-between gap-3 text-[13px] font-bold">
                  <span>{twin.name} books</span>
                  <span className="num font-black">{formatRM(preview.accountCheck.statement)}</span>
                </div>
              )}
            </div>
            {twin && (
              <>
                <button type="button" className="btn-primary w-full" disabled={pending} onClick={() => read(undefined, twin.id)}>
                  <ArrowRight size={16} strokeWidth={2.5} aria-hidden /> Read it as {twin.name}
                </button>
                {/* Importing it here anyway needs this switched on: the Import button stays disabled until then. */}
                <div className="card !py-1">
                  <Toggle label={`Import to ${preview.account.name} anyway`} hint="I know this is the right account" checked={ackAccount} onChange={(e) => setAckAccount(e.target.checked)} />
                </div>
              </>
            )}
          </div>
        )}

        {preview.oneSided.length > 0 && (
          <div className={`${BANNER.warn} flex-col items-stretch gap-1`}>
            <p className="flex gap-2 font-black">
              <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden />
              {preview.oneSided.length} transfer{preview.oneSided.length === 1 ? "" : "s"} between your accounts {preview.oneSided.length === 1 ? "has" : "have"} no matching line on the other side
            </p>
            <p className="text-xs font-semibold leading-snug">
              A transfer should appear on both accounts&apos; statements. These didn&apos;t, so the money probably went to (or came from) an account this app doesn&apos;t track. If so, add that account in Settings and
              edit these transfers; otherwise the two balances will drift apart by these amounts.
            </p>
            <ul className="mt-0.5 space-y-1 text-xs font-semibold">
              {preview.oneSided.slice(0, 8).map((t, i) => (
                <li key={i}>
                  {dayLabel(t.date)} · <strong className="font-black">{t.amount > 0 ? "+" : "−"}{formatRM(Math.abs(t.amount))}</strong> · {t.note || "transfer"}
                  <span className="text-muted"> ({t.where === "other" ? "from the other account's statement; not on this one" : "on this statement; not on the other account's"})</span>
                </li>
              ))}
              {preview.oneSided.length > 8 && <li>…and {preview.oneSided.length - 8} more</li>}
            </ul>
          </div>
        )}

        {preview.csv && (
          <div>
            <button type="button" className="inline-flex min-h-11 items-center text-xs font-extrabold text-accent-strong" aria-expanded={remap} onClick={() => setRemap((v) => !v)}>
              {remap ? "Hide the column choices" : "Dates, amounts or payees look wrong? Change the columns"}
            </button>
            {remap && (
              <div className="mt-2 space-y-2">
                <p className="sub !text-xs">Reading the file again with other columns starts this review over; changes you have made here are not carried across.</p>
                <ColumnMapper sample={preview.csv.sample} headers={preview.csv.headers} initial={preview.csv.layout} busy={pending} onApply={(o) => void read(o)} />
              </div>
            )}
          </div>
        )}

        {preview.openingBalance !== null && preview.account.existingEntries === 0 && (
          <div className="rounded-2xl bg-card-subtle px-3">
            <Toggle
              checked={setOpening}
              onChange={(e) => setSetOpening(e.target.checked)}
              label={`Set ${preview.account.name}'s starting balance to ${formatRM(preview.openingBalance)}`}
              hint={`The balance before the first line, so the app matches your bank.${check.openingVerified ? "" : " The statement didn't state it, so this is worked out from the first line: check it against your statement."}`}
            />
          </div>
        )}
      </section>

      <p className="px-1 text-xs font-bold leading-relaxed text-muted">
        <strong className="font-black text-foreground">{stats.fresh}</strong> new
        {stats.duplicates > 0 && <> · {stats.duplicates} already recorded (skipped)</>}
        {stats.holds > 0 && <> · {stats.holds} lines that cancel out: card holds and reversed transfers (skipped)</>}
        {preview.leftOut > 0 && <> · {preview.leftOut} earlier lines left out (before {dayLabel(startDate)})</>}
        {lookCount > 0 && <> · <strong className="font-black text-warn">{lookCount}</strong> need a look</>}
      </p>

      {/* The statement against your books, every line its own decision, or one decision for all of a payee's lines. */}
      <div className="seg" role="group" aria-label="Group the lines">
        {(
          [
            ["books", "Side by side"],
            ["line", "By line"],
            ["payee", "By payee"],
          ] as const
        ).map(([v, label]) => (
          <button
            key={v}
            type="button"
            aria-pressed={view === v}
            className={`seg-item ${view === v ? "on" : ""}`}
            onClick={() => {
              setView(v);
              setShown(PAGE);
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {/* The counts are the filters: a tag per group, the chosen one carries a check and a ring (never colour alone). */}
      {view !== "books" && (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter lines">
          {filters.map(({ f, label, tone }) => (
            <button key={f} type="button" aria-pressed={filter === f} onClick={() => chooseFilter(f)} className={`pill min-h-11 px-3.5 text-xs ${tone} ${filter === f ? "ring-2 ring-accent-strong" : ""}`}>
              {filter === f && <Check size={12} strokeWidth={3.2} aria-hidden />}
              {label}
            </button>
          ))}
        </div>
      )}

      {view === "books" ? (
        <BooksView
          rows={rows}
          books={preview.books}
          renderLine={renderLine}
          onSame={same}
          onNotSame={notSame}
          onSkip={(key) => patch(key, { kind: "skip", categoryId: null })}
          onRestore={(entryId) => setRows((all) => pairAgain(all, entryId))}
          shown={shown}
          onMore={() => setShown((n) => n + PAGE)}
        />
      ) : visible.length === 0 ? (
        <div className="card py-10 text-center">
          {filter === "attention" ? (
            <>
              <p className="text-sm font-black">Nothing needs a look.</p>
              <p className="sub mt-1">Switch to “All” to review everything.</p>
            </>
          ) : (
            <p className="text-sm font-black">Nothing here.</p>
          )}
        </div>
      ) : (
        // One card of compact lines (name, category, amount), or of payees when grouped. A line that needs a look opens by itself; any other opens on a tap.
        <ul className="rows">{view === "payee" ? groups.slice(0, shown).map(renderGroup) : visible.slice(0, shown).map((r) => renderLine(r))}</ul>
      )}
      {view !== "books" && listLength > shown && (
        <button type="button" className="btn w-full" onClick={() => setShown((n) => n + PAGE)}>
          Show {Math.min(PAGE, listLength - shown)} more {view === "payee" ? "payees" : "lines"}
        </button>
      )}

      {error && (
        <p role="alert" className="banner banner-danger leading-snug">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden />
          <span>{error}</span>
        </p>
      )}
      {unreachableBanner}

      {/* The commit bar. It floats above the phone's tab bar (the floating bar and the raised Add button, about 100 px, plus the iPhone's safe area), and this one shadow is the
          design's single exception to "no shadows": the bar lies over white cards, so nothing else would set it apart. */}
      <div className="card sticky bottom-[calc(6.75rem+env(safe-area-inset-bottom))] z-10 space-y-2.5 px-4 py-3.5 shadow-[0_-8px_30px_rgba(0,0,0,0.12)] md:bottom-4">
        {check.mismatches.length > 0 && (
          <label className="flex items-start gap-2 text-[13px] font-bold">
            <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-accent-strong" />I&apos;ve checked the lines marked red and want to import anyway.
          </label>
        )}
        {twin && !ackAccount && <p className="sub !text-[11px]">Switch on &ldquo;Import to {preview.account.name} anyway&rdquo; above, or read it as {twin.name}.</p>}
        {tally && apart !== null && (
          <p role="status" className="flex items-start gap-1.5 text-xs font-bold leading-snug">
            {apart === 0 ? <CheckCircle2 size={14} className="mt-px shrink-0 text-good" aria-hidden /> : <AlertTriangle size={14} className="mt-px shrink-0 text-warn" aria-hidden />}
            <span className="min-w-0">
              {apart === 0 ? (
                <>
                  <b className="font-black">Ties to the bank:</b> {preview.account.name} would show {formatRM(tally.bank)} on {dayLabel(tally.date)}.
                </>
              ) : (
                <>
                  <b className="font-black">
                    {formatRM(Math.abs(apart))} {apart > 0 ? "above" : "below"} the bank
                  </b>{" "}
                  ({formatRM(tally.bank)} on {dayLabel(tally.date)}).
                  {startGap !== 0 && ` ${formatRM(Math.abs(startGap))} ${startGap > 0 ? "above" : "below"} was there before this statement began.`}
                </>
              )}
              {/* Equal amounts tie whether or not they are the same payment, so a tie says nothing about an unchecked pair. */}
              {unsure > 0 && ` ${unsure} added-up ${unsure === 1 ? "pair" : "pairs"} still to check.`}
            </span>
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          {/* On a phone the balance line above and the button's own count say it all, and the bar must not eat the screen. */}
          <div className={`min-w-0 flex-1 basis-40 ${tally && problems.size === 0 ? "hidden md:block" : ""}`}>
            <p className="text-[13px] font-black">
              {toImport.length} {toImport.length === 1 ? "line" : "lines"} to import
            </p>
            {problems.size > 0 ? (
              <button
                type="button"
                className="mt-0.5 flex min-h-11 items-start gap-1 text-left text-[11px] font-bold leading-snug text-warn underline"
                onClick={() => {
                  setView("line");
                  chooseFilter("attention");
                }}
              >
                <AlertTriangle size={12} className="mt-px shrink-0" aria-hidden />
                <span>
                  {problems.size} line{problems.size === 1 ? " needs" : "s need"} a category or account before you can import. Show {problems.size === 1 ? "it" : "them"}.
                </span>
              </button>
            ) : (
              <p className="sub !text-[11px]">Every line is sorted</p>
            )}
          </div>
          <button className={`btn-primary shrink-0 ${tally && problems.size === 0 ? "w-full md:w-auto" : ""}`} onClick={save} disabled={pending || problems.size > 0 || toImport.length === 0 || (check.mismatches.length > 0 && !ack) || (!!twin && !ackAccount)}>
            {pending && <Loader2 size={16} strokeWidth={3} className="animate-spin motion-reduce:animate-none" />} Import {toImport.length} {toImport.length === 1 ? "entry" : "entries"}
            {!pending && <ArrowRight size={16} strokeWidth={2.5} aria-hidden />}
          </button>
        </div>
      </div>
    </>,
  );
}
