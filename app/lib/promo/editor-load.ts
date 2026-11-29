import { expectedUpdatedAtSchema } from "@/lib/coupons/input";
import { defaultPromoModal, parsePromoModal, type PromoModal } from "./schema";
import { parsePromoWindowId } from "./windows";

/**
 * What the page of a welcome window decides when it opens, apart from the
 * component that shows it: a NEW window opens on the blank default, and the
 * administrator's read of an existing one (`getPromoWindow`) becomes a page to
 * show, a window that is NOT THERE, or a FAILURE, and nothing in between.
 *
 * The rule the read is built on and the page must not undo: a read that did
 * not work is never "an empty window". The page would open on the blank
 * default, and an administrator who then saved would replace the real window
 * with it. So an answer that says it failed, a call that threw (the network, a
 * session that lapsed) and an answer that is not the shape the server sends
 * (an older or newer build, a proxy's page) are all `failed`, and the screen
 * offers to try again. Only an answer that SAYS `not_found` is "not found".
 *
 * Even an answer that says `ok` is checked: it must be the window that was
 * asked for, its version an instant with milliseconds (a version the next save
 * could not name would make every save `invalid`), and its setting a window
 * the schema accepts. The one exception is a row the server flags
 * `unreadable`: it sends the blank default under the row's name, and the page
 * opens on that, says so, and holds the save to the row's version.
 */

export type PromoLoad =
  | {
      kind: "ready";
      /** The window's id; null for a window not created yet. */
      id: string | null;
      setting: PromoModal;
      /** The version the page was shown; null for a window not created yet. */
      updatedAt: string | null;
      /** A row exists but was not a window: `setting` is the blank default. */
      unreadable: boolean;
    }
  /** No window has that id (any more), or the address names none. */
  | { kind: "not_found" }
  | { kind: "failed" };

const FAILED: PromoLoad = { kind: "failed" };
const NOT_FOUND: PromoLoad = { kind: "not_found" };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * What the page of a NEW window opens on: the blank default (no name yet,
 * switched off, empty texts), no id and no version. A function, so what one
 * page edits is never what the next one gets.
 */
export function newWindowLoad(): PromoLoad {
  return {
    kind: "ready",
    id: null,
    setting: defaultPromoModal(),
    updatedAt: null,
    unreadable: false,
  };
}

/**
 * The setting of a row the server could not read: the blank default under the
 * row's name, as the server's read of one window sends it. Its name may itself be one the
 * schema refuses (a row written by hand), so it is taken as text and the form
 * says what is wrong with it when she saves.
 */
function unreadableSetting(raw: unknown): PromoModal | null {
  const parsed = parsePromoModal(raw);
  if (parsed) return parsed;
  if (!isObject(raw) || typeof raw.name !== "string") return null;
  return { ...defaultPromoModal(), name: raw.name };
}

/** The answer of the read of window `wanted`, as the page shows it. Never throws. */
export function loadFrom(reply: unknown, wanted: string): PromoLoad {
  if (!isObject(reply)) return FAILED;
  if (reply.ok === false && reply.error === "not_found") return NOT_FOUND;
  if (reply.ok !== true) return FAILED;

  // The window that was asked for, and no other (the server answers the id in
  // its own spelling, lower case; the address may have had capitals).
  const id = parsePromoWindowId(reply.id);
  if (id === null || id !== parsePromoWindowId(wanted)) return FAILED;

  // An existing window always has a version: null or missing is a broken answer.
  const version = expectedUpdatedAtSchema.safeParse(reply.updatedAt);
  if (!version.success || typeof version.data !== "string") return FAILED;
  if (typeof reply.unreadable !== "boolean") return FAILED;

  const setting = reply.unreadable
    ? unreadableSetting(reply.setting)
    : parsePromoModal(reply.setting);
  if (setting === null) return FAILED;
  return {
    kind: "ready",
    id,
    setting,
    updatedAt: version.data,
    unreadable: reply.unreadable,
  };
}

/**
 * Runs the read of window `wanted` and decides what it means; a call that
 * throws is a failure, never a blank page.
 */
export async function loadPromo(
  read: () => Promise<unknown>,
  wanted: string,
): Promise<PromoLoad> {
  try {
    return loadFrom(await read(), wanted);
  } catch {
    return FAILED;
  }
}
