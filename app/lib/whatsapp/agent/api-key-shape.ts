/**
 * What the screen and the server both need to know about the model's key
 * without touching it: the shape a key must have, what the screen is told
 * about the stored one, and the words a save can fail with. PURE (it runs in
 * the browser too): no database, no model, no secret.
 */

/** What an administrator sees about the key. Never the key itself. */
export type AgentKeyStatus = {
  /**
   * Which key the agent would call with: the one stored from this screen, the
   * `ANTHROPIC_API_KEY` variable of the server, or none.
   */
  source: "stored" | "environment" | "none";
  /** The stored key's last four characters; null when none is stored. */
  hint: string | null;
  /** When the stored key was saved (an ISO instant); null when none is. */
  updatedAt: string | null;
  /**
   * A key IS stored but this server cannot open it (the secret that sealed it
   * changed): it has to be typed again.
   */
  unreadable: boolean;
};

/** Every way a save can end without saving, as the screen's keys. */
export const KEY_SAVE_ERRORS = [
  "invalid",
  "rejected",
  "rate_limited",
  "forbidden",
  "failed",
  "timeout",
] as const;
export type KeySaveError = (typeof KEY_SAVE_ERRORS)[number];

export type AgentKeyStatusReply =
  | { ok: true; status: AgentKeyStatus }
  | { ok: false; error: "forbidden" | "failed" | "timeout" };

export type AgentKeySaveReply =
  | {
      ok: true;
      status: AgentKeyStatus;
      /**
       * Whether the provider said it accepts the key. `false` is "nobody could
       * tell" (it did not answer in time): the key is saved all the same, and
       * the first test shows whether it works.
       */
      verified: boolean;
    }
  | { ok: false; error: KeySaveError };

export const KEY_MAX_LENGTH = 400;

/**
 * A secret key of Anthropic's API: `sk-ant-` and then letters, digits, `-` and
 * `_`. An ADMIN key of the console (`sk-ant-admin…`) is not one: it manages
 * the organisation and cannot call a model.
 */
const KEY_SHAPE = /^sk-ant-[A-Za-z0-9_-]{20,}$/;

/**
 * The key as it will be stored (what was typed, without the spaces around it),
 * or why it cannot be one: `empty`, or `not_a_key` (another provider's key, a
 * key cut short, an admin key, text with spaces inside).
 */
export function readTypedKey(
  raw: unknown,
): { ok: true; key: string } | { ok: false; problem: "empty" | "not_a_key" } {
  if (typeof raw !== "string") return { ok: false, problem: "not_a_key" };
  const key = raw.trim();
  if (key === "") return { ok: false, problem: "empty" };
  if (
    key.length > KEY_MAX_LENGTH ||
    !KEY_SHAPE.test(key) ||
    key.startsWith("sk-ant-admin")
  ) {
    return { ok: false, problem: "not_a_key" };
  }
  return { ok: true, key };
}

/** The four characters the screen shows of a stored key. */
export const keyHint = (key: string): string => key.slice(-4);
