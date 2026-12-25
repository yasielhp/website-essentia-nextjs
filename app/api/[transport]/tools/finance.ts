import { ledgerTotals } from "@/lib/payments/ledger";
import { readLedger } from "@/lib/payments/read-ledger";
import type { UnifiedRow } from "@/lib/payments/ledger-rows";
import { json, defineTool, fail, type ToolServer } from "@/lib/mcp/tool";
import { dayShape, pagingShape } from "@/lib/mcp/paging";

/** A line as the assistant reads it. */
function line(r: UnifiedRow) {
  return {
    type: r.type,
    id: r.id,
    // A bonus has no name of its own: it is its sessions.
    title:
      r.bonusSessions !== undefined
        ? `Bono de ${r.bonusSessions} sesiones${r.tierLabel ? ` · ${r.tierLabel}` : ""}`
        : r.title,
    client: r.client,
    date: r.date?.slice(0, 10) ?? null,
    created_at: r.created_at,
    amount_eur: r.amount,
    list_price_eur: r.listAmount ?? null,
    owed_eur: r.owed ?? 0,
    status: r.status,
    paid_with: r.paidWith ?? null,
    coupon: r.coupon
      ? {
          code: r.coupon.code,
          price_eur: r.coupon.listEur,
          discount_eur: r.coupon.discountEur,
        }
      : null,
  };
}

/** The money: what came in, what is owed, and every line behind it. */
export function registerFinanceTools(server: ToolServer): void {
  defineTool(
    server,
    "list_transactions",
    {
      title: "List Transactions",
      description:
        "The ledger for a date range (by the day each line was created or bought; default the last 30 days): bookings, bonus sales, gift cards sold (and redemptions with no booking), memberships, race and course places, newest first, with totals — income received and money still owed. Money counts once, in the sale of a bonus or gift card; a booking that uses one, or one given away, collects 0. The same lines as the dashboard's Transactions screen.",
      inputSchema: {
        from: dayShape.optional(),
        to: dayShape.optional(),
        ...pagingShape,
      },
    },
    async ({ from, to, limit, offset }) => {
      const today = new Date();
      const end = to ?? today.toISOString().slice(0, 10);
      const start =
        from ??
        new Date(today.getTime() - 30 * 86_400_000).toISOString().slice(0, 10);

      let ledger;
      try {
        ledger = await readLedger({ from: start, to: end });
      } catch {
        return fail("Could not read the ledger.");
      }
      const totals = ledgerTotals(ledger.rows);

      return json({
        range: { from: start, to: end },
        totals: {
          income_received_eur: totals.revenue,
          still_owed_eur: totals.owed,
          lines: totals.total,
          completed_lines: totals.completed,
        },
        lines: ledger.rows.slice(offset, offset + limit).map(line),
        has_more: ledger.rows.length > offset + limit,
        ...(ledger.truncated ? { truncated: true } : {}),
      });
    },
  );
}
