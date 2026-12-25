import { z } from "zod";
import { findGiftableTier } from "@/lib/gifts/catalog";
import { giftDifferenceCents, giftValueCents } from "@/lib/gifts/change-rules";
import { readGiftChanges } from "@/lib/gifts/changes";
import { GIFT_DESK_METHODS } from "@/lib/gifts/desk-schema";
import { asTeam, type TeamFailure } from "@/lib/gifts/team-call";

/**
 * A card given for one treatment and used for another (Terms 3.6; owner's
 * decision, 2026-12-25): what it is worth pays for the new one, and only the
 * difference is collected, at the centre. A cheaper one gives nothing back,
 * and the card keeps its worth for a later change.
 *
 * SERVER ONLY; the door is `app/actions/gifts.ts`. The treatment and its price
 * are read here (`findGiftableTier`), never taken from the input: the browser
 * sends the difference it SHOWED, and another one is refused
 * (`treatment_changed`). The write is one transaction of the database's
 * (`change_gift_treatment`, 20261227_gift_treatment_change.sql), which judges
 * the card again under its lock, so a second press collects nothing twice.
 *
 * It sends nothing: «Reenviar» sends the card with its new treatment.
 */

const DEADLINE_MS = 8_000;

const changeInput = z.strictObject({
  id: z.guid(),
  /** The treatment the card had on the screen. */
  fromTierId: z.guid(),
  tierId: z.guid(),
  /** The difference shown, 0 for none. */
  expectedExtraCents: z.int().min(0),
  /** How the difference was paid; null with none. */
  paidMethod: z.enum(GIFT_DESK_METHODS).nullable(),
});

export type ChangeTreatmentReply =
  | { ok: true }
  | {
      ok: false;
      error:
        | TeamFailure
        | "invalid"
        | "not_found"
        | "not_editable"
        | "expired"
        | "not_giftable"
        /** The card, or the difference, is not the one on the screen. */
        | "treatment_changed";
    };

const REFUSED: Record<
  string,
  Exclude<ChangeTreatmentReply, { ok: true }>["error"]
> = {
  not_found: "not_found",
  not_editable: "not_editable",
  expired: "expired",
  changed: "treatment_changed",
  no_method: "invalid",
};

export async function changeGiftTreatmentCore(
  accessToken: string | null,
  input: unknown,
): Promise<ChangeTreatmentReply> {
  const run = await asTeam(
    accessToken,
    DEADLINE_MS,
    "change treatment",
    async (call): Promise<ChangeTreatmentReply> => {
      const parsed = changeInput.safeParse(input);
      if (!parsed.success) return { ok: false, error: "invalid" };
      const { id, fromTierId, tierId, expectedExtraCents, paidMethod } =
        parsed.data;
      if (tierId === fromTierId || (expectedExtraCents > 0 && !paidMethod)) {
        return { ok: false, error: "invalid" };
      }

      const { data, error } = await call.db
        .from("gift_cards")
        .select("price_cents")
        .eq("id", id)
        .maybeSingle();
      if (error) throw new Error("read");
      if (!data) return { ok: false, error: "not_found" };
      const [changes, treatment] = await Promise.all([
        readGiftChanges(call.db, [id]),
        findGiftableTier(call.db, tierId),
      ]);
      if (treatment === "failed") throw new Error("read");
      if (!treatment) return { ok: false, error: "not_giftable" };
      const extra = giftDifferenceCents(
        giftValueCents((data as { price_cents: number }).price_cents, changes),
        treatment.priceCents,
      );
      if (extra !== expectedExtraCents) {
        return { ok: false, error: "treatment_changed" };
      }

      call.wrote = true;
      const { data: answer, error: refused } = await call.db.rpc(
        "change_gift_treatment",
        {
          p_id: id,
          p_from_tier: fromTierId,
          p_tier: tierId,
          p_service: treatment.serviceId,
          p_name: treatment.name,
          p_minutes: treatment.minutes,
          p_price_cents: treatment.priceCents,
          p_extra_cents: extra,
          p_method: extra > 0 ? paidMethod : null,
          p_by: call.team.userId,
        },
      );
      if (refused) throw new Error("write");
      if (answer !== "ok") {
        return { ok: false, error: REFUSED[String(answer)] ?? "failed" };
      }
      console.info(
        `[gifts] gift ${id} changed treatment by team member ${call.team.userId}`,
      );
      return { ok: true };
    },
  );
  return run.done ? run.value : { ok: false, error: run.error };
}
