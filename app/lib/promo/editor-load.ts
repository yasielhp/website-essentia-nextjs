import { expectedUpdatedAtSchema } from "@/lib/coupons/input";
import { parsePromoModal, type PromoModal } from "./schema";

/**
 * What the page of the promotional window decides when it opens, apart from the
 * component that shows it: the administrator's read of the setting (`getPromoModal`)
 * becomes either a page to show or a FAILURE, and nothing in between.
 *
 * The rule is the one `readPromoModalForAdmin` is built on and the page must not
 * undo: a read that did not work is never "an empty window". The page would open
 * on the blank default, and an administrator who then saved would replace the
 * real window with it. So an answer that says it failed, a call that threw (the
 * network, a session that lapsed) and an answer that is not the shape the
 * server sends (an older or newer build, a proxy's page) are all `failed`, and
 * the screen offers to try again.
 *
 * Even an answer that says `ok` is checked: the setting must be a window the
 * schema accepts (it is always one the server parsed itself, `unreadable` being
 * the flag for the row that was not) and the version must be an instant (or
 * null: there is no row yet). Anything else is `failed`, because a version the
 * next save could not name would make every save `invalid`.
 */

export type PromoLoad =
  | {
      kind: "ready";
      setting: PromoModal;
      /** The version the page was shown; null when there is no row yet. */
      updatedAt: string | null;
      /** A row exists but was not a window: `setting` is the blank default. */
      unreadable: boolean;
    }
  | { kind: "failed" };

const FAILED: PromoLoad = { kind: "failed" };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The answer of the read, as the page shows it. Never throws. */
export function loadFrom(reply: unknown): PromoLoad {
  if (!isObject(reply) || reply.ok !== true) return FAILED;
  const setting = parsePromoModal(reply.setting);
  if (setting === null) return FAILED;
  // `undefined` is "no expectation" to the schema, and here a missing version
  // is a broken answer: it has to be an instant or an explicit null.
  const version = expectedUpdatedAtSchema.safeParse(reply.updatedAt);
  if (!version.success || version.data === undefined) return FAILED;
  if (typeof reply.unreadable !== "boolean") return FAILED;
  return {
    kind: "ready",
    setting,
    updatedAt: version.data,
    unreadable: reply.unreadable,
  };
}

/** Runs the read and decides what it means; a call that throws is a failure, never a blank page. */
export async function loadPromo(
  read: () => Promise<unknown>,
): Promise<PromoLoad> {
  try {
    return loadFrom(await read());
  } catch {
    return FAILED;
  }
}
