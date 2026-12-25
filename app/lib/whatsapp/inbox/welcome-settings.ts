import { ADMIN_ROLES, AuthError, requireRole } from "@/lib/auth-guard";
import {
  readWelcomeSetting,
  writeWelcomeSetting,
  type WelcomeRead,
} from "@/lib/settings/app-settings";
import { withinDeadline } from "@/lib/whatsapp/inbox/store";
import {
  missingWelcomeTexts,
  welcomeSettingSchema,
  type WelcomeReply,
  type WelcomeSetting,
} from "@/lib/whatsapp/inbox/welcome-rules";
import { loggable } from "@/lib/whatsapp/safe-log";

/**
 * What the Settings card does with the automatic welcome (`welcome-rules.ts`):
 * reads it and saves it. SERVER ONLY, administrators only, asked of the server
 * (`requireRole`) BEFORE anything is read or validated; any way of not being
 * one is the same `forbidden`. The Server Actions of
 * `app/actions/whatsapp-welcome.ts` are thin doors onto these two functions.
 *
 * Both answer within a deadline whatever the database does (Next runs a page's
 * actions one at a time: a hung read must not hold up the rest), and neither
 * throws. The body of a save is a STRICT schema: nothing the browser invents
 * rides along, and a text is scrubbed (controls, odd characters) and refused
 * when it is over the limit, never cut. The text itself is never logged: it is
 * client-facing wording, and a log is the wrong place for it.
 */

const SETTINGS_DEADLINE_MS = 8_000;

/** What a test may stand in for. The actions pass nothing. */
export type WelcomeSettingsDeps = {
  requireAdmin?: (accessToken: string | null) => Promise<{ userId: string }>;
  read?: () => Promise<WelcomeRead>;
  write?: (value: WelcomeSetting, userId: string) => Promise<void>;
  deadlineMs?: number;
};

/** The administrator asking, or null for anybody else (or a token that does not check out). */
async function administrator(
  accessToken: string | null,
  deps: WelcomeSettingsDeps,
): Promise<{ userId: string } | null> {
  try {
    return await (
      deps.requireAdmin ?? ((token) => requireRole(token, ADMIN_ROLES))
    )(accessToken);
  } catch (err) {
    if (!(err instanceof AuthError)) {
      console.error("[inbox welcome] could not check the role:", loggable(err));
    }
    return null;
  }
}

export async function readWelcomeCore(
  accessToken: string | null,
  deps: WelcomeSettingsDeps = {},
): Promise<WelcomeReply> {
  if (!(await administrator(accessToken, deps))) {
    return { ok: false, error: "forbidden" };
  }
  try {
    const read = await withinDeadline(
      (deps.read ?? (() => readWelcomeSetting()))(),
      deps.deadlineMs ?? SETTINGS_DEADLINE_MS,
      "read the welcome",
    );
    // `unreadable` only for a stored row the schema refuses (the card offers
    // to replace it); a read that could not be made is `failed` (it offers to
    // try again).
    if (read.kind === "ok") return { ok: true, setting: read.setting };
    return {
      ok: false,
      error: read.kind === "unreadable" ? "unreadable" : "failed",
    };
  } catch (err) {
    console.error("[inbox welcome] could not read the setting:", loggable(err));
    return { ok: false, error: "failed" };
  }
}

export async function saveWelcomeCore(
  accessToken: string | null,
  input: unknown,
  deps: WelcomeSettingsDeps = {},
): Promise<WelcomeReply> {
  const admin = await administrator(accessToken, deps);
  if (!admin) return { ok: false, error: "forbidden" };
  const parsed = welcomeSettingSchema.safeParse(input);
  if (!parsed.success || missingWelcomeTexts(parsed.data).length > 0) {
    return { ok: false, error: "invalid" };
  }
  try {
    await withinDeadline(
      (deps.write ?? writeWelcomeSetting)(parsed.data, admin.userId),
      deps.deadlineMs ?? SETTINGS_DEADLINE_MS,
      "save the welcome",
    );
    return { ok: true, setting: parsed.data };
  } catch (err) {
    console.error("[inbox welcome] could not save the setting:", loggable(err));
    return { ok: false, error: "failed" };
  }
}
