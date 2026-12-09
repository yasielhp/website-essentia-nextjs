import { describe, expect, test } from "bun:test";
import { payLinkCardView, type PayLinkStateRead } from "./payment-link-view";

/**
 * What the booking's page says about a payment link. The server answers
 * `heldUntil` for any booking that EVER had a link, so the booking's status
 * decides whether it is still true.
 */

const NOW = new Date("2026-12-10T12:00:00.000Z");
const FUTURE = "2026-12-11T09:00:00.000Z";
const PAST = "2026-12-10T08:00:00.000Z";

const state = (over: Partial<PayLinkStateRead> = {}): PayLinkStateRead => ({
  ok: true,
  canIssue: true,
  problem: null,
  heldUntil: null,
  ...over,
});

const view = (
  status: string | null,
  s: PayLinkStateRead | null,
  now: Date = NOW,
) => payLinkCardView({ status, state: s, now });

describe("a booking waiting for payment", () => {
  test("no link yet and one can be made: the card offers it", () => {
    expect(view("pending", state())).toEqual({
      show: true,
      hold: "none",
      heldUntil: null,
      canIssue: true,
      problem: null,
    });
  });

  test("a link that still works: the hour is held until then", () => {
    expect(view("pending", state({ heldUntil: FUTURE }))).toEqual({
      show: true,
      hold: "held",
      heldUntil: FUTURE,
      canIssue: true,
      problem: null,
    });
  });

  test("a link whose deadline has passed: expired, and a new one can be made", () => {
    expect(view("pending", state({ heldUntil: PAST }))).toEqual({
      show: true,
      hold: "expired",
      heldUntil: PAST,
      canIssue: true,
      problem: null,
    });
  });

  test("the instant of the deadline itself is already expired", () => {
    expect(
      view("pending", state({ heldUntil: NOW.toISOString() })),
    ).toMatchObject({ hold: "expired" });
  });

  test("held but no new link can be made: still shown, with the reason", () => {
    expect(
      view(
        "pending",
        state({ canIssue: false, problem: "past", heldUntil: FUTURE }),
      ),
    ).toEqual({
      show: true,
      hold: "held",
      heldUntil: FUTURE,
      canIssue: false,
      problem: "past",
    });
  });
});

describe("nothing to show", () => {
  test("no link and no way to make one", () => {
    expect(
      view("pending", state({ canIssue: false, problem: "not_centre" })),
    ).toEqual({ show: false });
  });

  test("the state was not read (it failed, or has not come yet)", () => {
    expect(view("pending", null)).toEqual({ show: false });
  });

  test("a booking that is no longer waiting says nothing, whatever its history holds", () => {
    // The link was used (confirmed), or the hour was released (cancelled):
    // «la hora está reservada» would be false.
    for (const status of [
      "confirmed",
      "completed",
      "cancelled",
      "draft",
      null,
    ]) {
      expect({
        status,
        view: view(
          status,
          state({ canIssue: false, problem: "not_open", heldUntil: FUTURE }),
        ),
      }).toEqual({ status, view: { show: false } });
      expect({
        status,
        view: view(
          status,
          state({ canIssue: false, problem: "not_open", heldUntil: PAST }),
        ),
      }).toEqual({ status, view: { show: false } });
    }
  });

  test("a deadline that cannot be read is no link", () => {
    expect(view("pending", state({ heldUntil: "soon" }))).toMatchObject({
      show: true,
      hold: "none",
      heldUntil: null,
    });
    expect(
      view(
        "pending",
        state({ canIssue: false, problem: "past", heldUntil: "soon" }),
      ),
    ).toEqual({ show: false });
  });
});
