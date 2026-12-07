import { z } from "zod";
import { ADMIN_ROLES, AuthError, requireRole } from "@/lib/auth-guard";
import { getAdminClient } from "@/lib/insforge-admin";
import {
  SERVICE_IDS,
  SERVICE_STATE_FIELDS,
  type ServiceSwitchError,
} from "@/lib/services/state";

/**
 * Pressing one of a service's two switches in Settings: «Se puede reservar»
 * (`service_settings.active`) or «Se ve en la web» (`service_settings.visible`).
 * It is what `setServiceState` runs; what the switches MEAN is in `state.ts`.
 *
 * SERVER ONLY, and deliberately not a `"use server"` module. The action is a
 * thin door onto this, and the reason it is apart is `deadlineMs`: a test must
 * be able to shorten the deadline, but every argument of an action comes from
 * the browser, so it cannot be one of the action's.
 *
 * THE ONLY WRITER OF THE TABLE. `service_settings` holds the services
 * themselves (deleting one takes its session types with it), and until now
 * nothing in the code wrote it. The write is here, with the service key (the
 * table has row level security and no write policy: the browser's roles
 * cannot), after three checks:
 *
 *  - WHO: an administrator, as the Settings screen is for. Asked of the
 *    server, BEFORE anything else, never taken from what the browser says.
 *  - WHAT: one switch, on or off, and no other key (`serviceStateInput` is
 *    strict). A service's name, its price and everything else of its row
 *    cannot be sent through it.
 *  - WHICH: one of the three services the site books (`SERVICE_IDS`), and a
 *    row that exists. The "coming soon" services have no switch.
 *
 * One UPDATE of that one column, and `updated_at` with it. A test
 * (`app/actions/session-types.test.ts`) reads the source of the whole app and
 * fails if anything else writes the table.
 */

/** The whole save shares this much time; past it the answer is `timeout`. */
export const SERVICE_STATE_SAVE_DEADLINE_MS = 8_000;

/**
 * What the screen sends, and nothing else. An unknown key is a refusal of the
 * whole save, not a key quietly dropped; `z.boolean()` refuses a yes or no
 * sent as text.
 */
const serviceStateInput = z.strictObject({
  serviceId: z.enum(SERVICE_IDS),
  field: z.enum(SERVICE_STATE_FIELDS),
  value: z.boolean(),
});

export type ServiceStateInput = z.infer<typeof serviceStateInput>;

/**
 * Why a switch did not move, as a key the screen translates: `forbidden` (not
 * an administrator, or no session the server can verify), `invalid`,
 * `not_found`, `failed`, `timeout` (it may or may not have been saved). The
 * list is `SERVICE_SWITCH_ERRORS`, beside the rules, so the screen can know
 * the keys without loading this module.
 */
export type ServiceStateSaveError = ServiceSwitchError;

export type ServiceStateSaveResult =
  { ok: true } | { ok: false; error: ServiceStateSaveError };

/** What the action does with the answer: whether a write may have landed. */
export type ServiceStateSaveOutcome = {
  reply: ServiceStateSaveResult;
  /**
   * True when the switch was written, or its write was begun and nobody knows
   * how it ended. The site's kept answers are dropped then, to be safe.
   */
  written: boolean;
};

const TIMEOUT = Symbol("timeout");

/**
 * One clock for the whole save. `within` answers with the work, or with
 * `TIMEOUT` when the clock runs out first; it never rejects, so a step left
 * behind at the deadline cannot become an unhandled rejection later.
 */
function clock(ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const up = new Promise<typeof TIMEOUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMEOUT), ms);
  });
  return {
    within<T>(
      work: PromiseLike<T>,
    ): Promise<{ value: T } | { thrown: unknown } | typeof TIMEOUT> {
      const settled = Promise.resolve(work).then(
        (value) => ({ value }),
        (thrown: unknown) => ({ thrown }),
      );
      return Promise.race([settled, up]);
    },
    stop: () => clearTimeout(timer),
  };
}

type DbAnswer = { data: unknown; error: unknown };

const refused = (
  error: ServiceStateSaveError,
  written = false,
): ServiceStateSaveOutcome => ({ reply: { ok: false, error }, written });

/**
 * Never throws, never answers with the database's text, and always answers
 * within `deadlineMs`. When the time is up it answers `timeout` and begins
 * nothing more; a write already on its way to the database is not called back,
 * which is why `timeout` after the write began counts as "may have been saved"
 * and the screen says so.
 */
export async function saveServiceStateCore(
  accessToken: string | null,
  input: unknown,
  { deadlineMs = SERVICE_STATE_SAVE_DEADLINE_MS }: { deadlineMs?: number } = {},
): Promise<ServiceStateSaveOutcome> {
  const time = clock(deadlineMs);
  let written = false;
  const late = (step: string): ServiceStateSaveOutcome => {
    console.error(`[service-state] no answer in time at: ${step}`);
    return refused("timeout", written);
  };
  const failed = (step: string, detail: unknown) => {
    // The database's own text names columns and constraints: it stays here.
    console.error(`[service-state] could not ${step}:`, detail);
  };

  try {
    const role = await time.within(requireRole(accessToken, ADMIN_ROLES));
    if (role === TIMEOUT) return late("the session check");
    if ("thrown" in role) {
      if (role.thrown instanceof AuthError) return refused("forbidden");
      failed("check the session", role.thrown);
      return refused("failed");
    }

    const parsed = serviceStateInput.safeParse(input);
    if (!parsed.success) return refused("invalid");
    const { serviceId, field, value } = parsed.data;

    // The one column of the switch that was pressed, and when. Each spelled
    // out: the column written is never a name that arrived from the browser.
    const updated_at = new Date().toISOString();
    const patch =
      field === "active"
        ? { active: value, updated_at }
        : { visible: value, updated_at };
    const db = getAdminClient().database;

    // From here on the write is on its way: if nobody answers, it may land.
    written = true;
    const saved = await time.within<DbAnswer>(
      db
        .from("service_settings")
        .update(patch)
        .eq("id", serviceId)
        .select("id"),
    );
    if (saved === TIMEOUT) return late("the switch");
    if ("thrown" in saved || saved.value.error) {
      written = false;
      failed(
        "save the switch",
        "thrown" in saved ? saved.thrown : saved.value.error,
      );
      return refused("failed");
    }
    if (((saved.value.data ?? []) as unknown[]).length === 0) {
      written = false;
      return refused("not_found");
    }
    return { reply: { ok: true }, written };
  } catch (err) {
    failed("save the switch", err);
    return refused("failed", written);
  } finally {
    time.stop();
  }
}
