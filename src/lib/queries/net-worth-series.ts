import { inArray, or } from "drizzle-orm";
import { getDb } from "@/db/client";
import { transactions } from "@/db/schema";
import { netWorthSeries, type NetWorthSeries } from "@/lib/analytics/net-worth";
import { listInvestments } from "./investments";
import { listAccounts } from "./reference";

/**
 * Net worth month by month, on Home's definition (`getNetWorth`): the balance of every account that is not archived and not an
 * investment, plus each investment's current value (`listInvestments`, the same function). The last point is that figure to
 * the sen. One query for the accounts, one for the entries that touch them, and the investments' own reads (a few per
 * investment account, as Home pays). All access goes through `getDb()`.
 */
export async function getNetWorthSeries(today: string): Promise<NetWorthSeries> {
  const [accs, invs] = await Promise.all([listAccounts(false), listInvestments(today)]);
  const counted = accs.filter((a) => a.type !== "investment");
  const ids = counted.map((a) => a.id);
  const db = await getDb();
  const entries =
    ids.length === 0
      ? []
      : db
          .select({
            id: transactions.id,
            date: transactions.date,
            type: transactions.type,
            amount: transactions.amount,
            accountId: transactions.accountId,
            toAccountId: transactions.toAccountId,
          })
          .from(transactions)
          .where(or(inArray(transactions.accountId, ids), inArray(transactions.toAccountId, ids)))
          .all();
  return netWorthSeries({
    accounts: counted.map((a) => ({ id: a.id, opening: a.openingBalance })),
    entries,
    investments: invs.map((r) => ({ series: r.series, value: r.value })),
    today,
  });
}
