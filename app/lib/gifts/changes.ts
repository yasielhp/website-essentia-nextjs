import type { getAdminClient } from "@/lib/insforge-admin";
import { selectInChunks } from "@/lib/chunk-ids";
import type { GiftChange } from "@/lib/gifts/change-rules";

/**
 * The changes of treatment of gift cards (`gift_card_changes`), as they are
 * read: the card's page and the ledger. SERVER ONLY; the one writer is the
 * database's `change_gift_treatment` (`change-treatment.ts`).
 */

type Db = ReturnType<typeof getAdminClient>["database"];

/** The table is not there yet (PostgREST's word, and Postgres's). */
const NO_TABLE = ["PGRST205", "42P01"];

/** The changes of these cards, oldest first. Throws on a failed read. */
export async function readGiftChanges(
  db: Db,
  cardIds: string[],
): Promise<GiftChange[]> {
  const { data, error } = await selectInChunks<
    GiftChange,
    { message: string; code?: string }
  >(cardIds, (ids) =>
    db
      .from("gift_card_changes")
      .select(
        "id, gift_card_id, from_name, to_name, extra_cents, paid_method, created_at",
      )
      .in("gift_card_id", ids)
      .order("created_at", { ascending: true }),
  );
  if (error) {
    // No table, no changes: 20261227_gift_treatment_change.sql not applied.
    if (error.code && NO_TABLE.includes(error.code)) return [];
    throw new Error("read");
  }
  return data ?? [];
}
