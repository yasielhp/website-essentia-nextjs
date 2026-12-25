import { AuthError } from "@/lib/auth-guard";
import { readGiftOptions, type GiftOption } from "@/lib/gifts/catalog";
import { homeGiftsSchema, type GiftChoice } from "@/lib/gifts/choice";
import { asTeam, type TeamCall, type TeamFailure } from "@/lib/gifts/team-call";
import {
  readGiftChoiceSetting,
  writeGiftChoiceSetting,
} from "@/lib/settings/app-settings";

/**
 * What can be given and what the home page promotes, as the dashboard reads
 * and saves it. SERVER ONLY. Through the gifts' own door (`asTeam`), and for
 * ADMINISTRATORS alone: what the centre sells is not the reception's to change.
 */

const DEADLINE_MS = 8_000;

export type GiftChoiceReply =
  | { ok: true; options: GiftOption[]; featured: GiftChoice["featured"] }
  | { ok: false; error: TeamFailure };

export type GiftChoiceSaveReply =
  { ok: true } | { ok: false; error: TeamFailure | "invalid" };

function adminOnly(call: TeamCall): void {
  if (call.team.role !== "admin") throw new AuthError("Forbidden", 403);
}

/** Every session type with its switch, and what is featured. A failed read is `failed`. */
export async function readGiftChoiceCore(
  accessToken: string | null,
): Promise<GiftChoiceReply> {
  const run = await asTeam(accessToken, DEADLINE_MS, "choice", async (call) => {
    adminOnly(call);
    const choice = await readGiftChoiceSetting(call.db);
    if (choice === null) throw new Error("read");
    const options = await readGiftOptions(call.db, choice);
    if (options === null) throw new Error("read");
    return { options, featured: choice.featured };
  });
  return run.done
    ? { ok: true, ...run.value }
    : { ok: false, error: run.error };
}

/**
 * Saves what the home page features, and leaves every gift switch as it is
 * stored (those are each session type's: `saveSessionTypeCore`). `written` says
 * the write landed or may have, so the caller tells the site also after a
 * `timeout`. The ids are not checked against the
 * catalogue: one that is nobody's switches nothing and is never drawn.
 */
export async function saveHomeGiftsCore(
  accessToken: string | null,
  input: unknown,
): Promise<{ reply: GiftChoiceSaveReply; written: boolean }> {
  const run = await asTeam(
    accessToken,
    DEADLINE_MS,
    "choice save",
    async (call): Promise<GiftChoiceSaveReply> => {
      adminOnly(call);
      const parsed = homeGiftsSchema.safeParse(input);
      if (!parsed.success) return { ok: false, error: "invalid" };
      const choice = await readGiftChoiceSetting(call.db);
      if (choice === null) throw new Error("read");
      call.wrote = true;
      await writeGiftChoiceSetting(
        { ...choice, featured: parsed.data.featured },
        call.team.userId,
        call.db,
      );
      return { ok: true };
    },
  );
  return {
    reply: run.done ? run.value : { ok: false, error: run.error },
    written: run.wrote,
  };
}
