import { describe, expect, test } from "bun:test";
import {
  deliveryOf,
  isUnconfirmed,
  STUCK_SENDING_MS,
  UNCONFIRMED_MARK,
} from "./delivery";

const T0 = Date.parse("2026-12-07T10:00:00.000Z");
const row = (status: "sending" | "sent" | "failed", error: string | null) => ({
  status,
  error,
  created_at: "2026-12-07T10:00:00.000Z",
});

describe("what the thread says of a message the team sent", () => {
  test("a message that is being sent is shown so for a while", () => {
    expect(deliveryOf(row("sending", null), T0 + 30_000)).toEqual({
      status: "sending",
      error: null,
    });
    expect(deliveryOf(row("sending", null), T0 + STUCK_SENDING_MS)).toEqual({
      status: "sending",
      error: null,
    });
  });

  test("one left at sending past what a send can take is shown as failed and unconfirmed, without being written", () => {
    expect(deliveryOf(row("sending", null), T0 + STUCK_SENDING_MS + 1)).toEqual(
      { status: "failed", error: UNCONFIRMED_MARK },
    );
  });

  test("every other state is shown as stored, whatever the age", () => {
    expect(deliveryOf(row("sent", null), T0 + 10 * 86_400_000)).toEqual({
      status: "sent",
      error: null,
    });
    expect(deliveryOf(row("failed", "131026: no WhatsApp"), T0)).toEqual({
      status: "failed",
      error: "131026: no WhatsApp",
    });
  });

  test("a date that cannot be read leaves the row alone", () => {
    expect(
      deliveryOf({ ...row("sending", null), created_at: "garbage" }, T0),
    ).toEqual({ status: "sending", error: null });
  });

  test("the mark is how the screen tells «we do not know if it arrived»", () => {
    expect(isUnconfirmed(`${UNCONFIRMED_MARK} socket hang up`)).toBe(true);
    expect(isUnconfirmed(UNCONFIRMED_MARK)).toBe(true);
    expect(isUnconfirmed("131047: window closed")).toBe(false);
    expect(isUnconfirmed(null)).toBe(false);
    expect(isUnconfirmed(undefined)).toBe(false);
  });
});
