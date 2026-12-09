import { describe, expect, test } from "bun:test";
import es from "../../../../../messages/es/dashboard.json";
import en from "../../../../../messages/en/dashboard.json";
import {
  PAY_LINK_ERROR_KEYS,
  deadlineParts,
  payLinkErrorKey,
  payLinkOutcome,
  requestPayLink,
} from "./payment-link-reply";

/**
 * What the two screens do with the server's answer about a payment link: the
 * sentence each error gets, and how a deadline reads on the centre's clock.
 */

const issued = {
  ok: true,
  bookingId: "b-1",
  url: "https://example.test/es/pagar/abc~def",
  locale: "es",
  expiresAt: "2027-07-15T10:00:00.000Z",
} as const;

describe("every answer the server can give has words, in both languages", () => {
  const errors = (messages: typeof es) =>
    messages.bookings.payLink.errors as Record<string, string>;

  test.each(PAY_LINK_ERROR_KEYS)("%s", (key) => {
    for (const messages of [es, en]) {
      const text = errors(messages)[key];
      expect(typeof text).toBe("string");
      // Not the raw key, not empty.
      expect(text).not.toBe(key);
      expect(text!.length).toBeGreaterThan(10);
    }
    expect(errors(es)[key]).not.toBe(errors(en)[key]);
  });

  test("the list is the whole of what the actions can answer", () => {
    const expected: string[] = [
      "already_paid",
      "failed",
      "forbidden",
      "invalid",
      "no_tier",
      "not_centre",
      "not_desk",
      "not_found",
      "not_open",
      "past",
      "session",
    ];
    expect([...PAY_LINK_ERROR_KEYS].map(String).sort()).toEqual(
      expected.sort(),
    );
  });
});

describe("payLinkErrorKey", () => {
  test("a known key stays, anything else is the generic failure", () => {
    expect(payLinkErrorKey("past")).toBe("past");
    expect(payLinkErrorKey("session")).toBe("session");
    expect(payLinkErrorKey("surprise")).toBe("failed");
    expect(payLinkErrorKey(undefined)).toBe("failed");
    expect(payLinkErrorKey(42)).toBe("failed");
    // Not an inherited property of an object.
    expect(payLinkErrorKey("constructor")).toBe("failed");
  });
});

describe("payLinkOutcome", () => {
  test("a good reply is the link", () => {
    expect(payLinkOutcome(issued)).toEqual({ kind: "issued", link: issued });
  });

  test("an error keeps its key", () => {
    expect(payLinkOutcome({ ok: false, error: "not_centre" })).toEqual({
      kind: "error",
      error: "not_centre",
    });
    expect(payLinkOutcome({ ok: false, error: "session" })).toEqual({
      kind: "error",
      error: "session",
    });
  });

  test("a missing or damaged reply is `failed`, never a link with nothing in it", () => {
    for (const reply of [
      undefined,
      null,
      "ok",
      {},
      { ok: true },
      { ok: true, url: "", expiresAt: issued.expiresAt },
      { ok: true, url: issued.url },
      { ok: true, url: issued.url, expiresAt: "not a date" },
      { ok: false },
      { ok: false, error: { nested: true } },
    ]) {
      expect(payLinkOutcome(reply)).toEqual({ kind: "error", error: "failed" });
    }
  });

  test("a call that throws is `failed`", async () => {
    expect(
      await requestPayLink(async () => {
        throw new Error("network");
      }),
    ).toEqual({ kind: "error", error: "failed" });
    expect(await requestPayLink(async () => issued)).toEqual({
      kind: "issued",
      link: issued,
    });
  });
});

describe("deadlineParts: the centre's clock, whatever the browser's", () => {
  test("a summer instant is read in Canary summer time (UTC+1)", () => {
    // 10:00 UTC in July is 11:00 in Tenerife; a zone bug would say 10:00.
    expect(deadlineParts("2027-07-15T10:00:00.000Z", "es")).toEqual({
      date: "15 jul 2027",
      time: "11:00",
    });
    expect(deadlineParts("2027-07-15T10:00:00.000Z", "en")).toEqual({
      date: "15 Jul 2027",
      time: "11:00",
    });
  });

  test("a winter instant is UTC", () => {
    expect(deadlineParts("2026-12-10T09:30:00.000Z", "es")).toEqual({
      date: "10 dic 2026",
      time: "09:30",
    });
  });

  test("it crosses midnight with the zone", () => {
    // 23:30 UTC on 15 July is 00:30 on the 16th in Tenerife.
    expect(deadlineParts("2027-07-15T23:30:00.000Z", "es")).toEqual({
      date: "16 jul 2027",
      time: "00:30",
    });
  });

  test("an instant that cannot be read is null", () => {
    expect(deadlineParts(null, "es")).toBeNull();
    expect(deadlineParts("", "es")).toBeNull();
    expect(deadlineParts("soon", "es")).toBeNull();
  });
});
