import { and, eq, gte, lte, ne, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { transactions } from "@/db/schema";

/**
 * How many entries in `from`..`to` (inclusive, ISO dates) were written by a statement import (`import_key` set) and how many
 * were typed. Transfers are left out, as in every analytic. With `accountId`, only entries on that account (the entry's own
 * account, not the other end of a transfer, which is excluded anyway). One grouped query. All access goes through `getDb()`.
 */
export async function getEntrySources(from: string, to: string, accountId?: number | null): Promise<{ imported: number; typed: number }> {
  const db = await getDb();
  const row = db
    .select({
      // An empty key is no fingerprint: typed, like a null one.
      imported: sql<number>`coalesce(sum(case when ${transactions.importKey} is not null and ${transactions.importKey} <> '' then 1 else 0 end), 0)`,
      typed: sql<number>`coalesce(sum(case when ${transactions.importKey} is null or ${transactions.importKey} = '' then 1 else 0 end), 0)`,
    })
    .from(transactions)
    .where(
      and(
        ne(transactions.type, "transfer"),
        gte(transactions.date, from),
        lte(transactions.date, to),
        accountId == null ? undefined : eq(transactions.accountId, accountId),
      ),
    )
    .get();
  return { imported: Number(row?.imported ?? 0), typed: Number(row?.typed ?? 0) };
}
