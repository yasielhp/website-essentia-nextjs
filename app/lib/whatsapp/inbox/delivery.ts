import type { MessageStatus } from "@/lib/whatsapp/inbox/types";

/**
 * What the thread says of a message the team sent: pure and importing nothing
 * server-side, so the screen loads the same rules the server does.
 *
 * A reply is written to the database as `sending` BEFORE it goes out, and
 * closed (`sent`, or `failed`) when Meta answers. When Meta does not answer
 * (the request left and nothing came back, or the function was cut) nobody
 * knows whether the client has it, and the one thing that must never happen is
 * a second copy sent by itself: the message is marked `[unconfirmed]` and the
 * team decides by hand. A row that stays `sending` for longer than a send can
 * take is the same case (the function that sent it died before it could say),
 * so it is READ as unconfirmed without writing anything.
 */

/** Starts the error of a message whose fate is unknown. */
export const UNCONFIRMED_MARK = "[unconfirmed]";

/**
 * How long a message may stay `sending`: Meta's own request gives up at 10
 * seconds and the whole send at 15, so two minutes is a row that was left.
 */
export const STUCK_SENDING_MS = 120_000;

/** Whether `error` says the message may or may not have reached her. */
export function isUnconfirmed(error: string | null | undefined): boolean {
  return typeof error === "string" && error.startsWith(UNCONFIRMED_MARK);
}

/**
 * The state and error a message is shown with. A `sending` row older than
 * `STUCK_SENDING_MS` is shown as failed and unconfirmed; every other row is
 * shown as it is stored. `createdAt` that cannot be read leaves the row alone.
 */
export function deliveryOf(
  row: {
    status: MessageStatus;
    error: string | null;
    created_at: string;
  },
  now: Date | number = Date.now(),
): { status: MessageStatus; error: string | null } {
  if (row.status === "sending") {
    const created = Date.parse(row.created_at);
    const current = typeof now === "number" ? now : now.getTime();
    if (
      Number.isFinite(created) &&
      Number.isFinite(current) &&
      current - created > STUCK_SENDING_MS
    ) {
      return { status: "failed", error: UNCONFIRMED_MARK };
    }
  }
  return { status: row.status, error: row.error };
}
