import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { claimFor, holdsClaim } from "./draft-claim";
import {
  PAY_TOKEN_MAX_LENGTH,
  payTokenFor,
  payTokenIsFor,
  payUrl,
  verifyPayToken,
} from "./pay-token";
import { resumeTokenFor, verifyResumeToken } from "./resume-token";

/**
 * The link of a booking the team made «pendiente de pago». The secret is the
 * claim cookie's; the tests set their own and put back whatever was there.
 */

const ID = "0f8b6c1e-3d2a-4b5c-9e7f-1a2b3c4d5e6f";
const OTHER = "11111111-2222-4333-8444-555555555555";
const NOW = new Date("2026-12-09T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const at = (ms: number) => new Date(NOW.getTime() + ms);

const saved = process.env.BOOKING_CLAIM_SECRET;
beforeAll(() => {
  process.env.BOOKING_CLAIM_SECRET = "test-pay-secret";
});
afterAll(() => {
  if (saved === undefined) delete process.env.BOOKING_CLAIM_SECRET;
  else process.env.BOOKING_CLAIM_SECRET = saved;
});

const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64url");
const partsOf = (token: string) => token.split("~") as [string, string];

describe("a token made here", () => {
  test("names its booking, in lower case, and when it expires, until that second", () => {
    const token = payTokenFor(ID.toUpperCase(), at(DAY));
    const claim = verifyPayToken(token, NOW);
    expect(claim).toEqual({ bookingId: ID, expiresAt: at(DAY) });
    expect(verifyPayToken(token, at(DAY - 1000))?.bookingId).toBe(ID);
  });

  test("is base64url and a tilde, never a dot, short enough for any address", () => {
    const token = payTokenFor(ID, at(DAY));
    expect(token).toMatch(/^[A-Za-z0-9_-]+~[A-Za-z0-9_-]+$/);
    // No dot: the proxy matcher would skip the payment page's path.
    expect(token).not.toContain(".");
    expect(token.length).toBeLessThan(PAY_TOKEN_MAX_LENGTH);
  });

  test("refuses to sign what is not a booking or not an instant", () => {
    expect(() => payTokenFor("not-an-id", at(DAY))).toThrow();
    expect(() => payTokenFor(ID, new Date("nope"))).toThrow();
    expect(() => payTokenFor(ID, new Date(0))).toThrow();
  });

  test("is for exactly one booking", () => {
    const token = payTokenFor(ID, at(DAY));
    expect(payTokenIsFor(token, ID, NOW)).toBe(true);
    expect(payTokenIsFor(token, ID.toUpperCase(), NOW)).toBe(true);
    expect(payTokenIsFor(token, OTHER, NOW)).toBe(false);
    expect(payTokenIsFor(undefined, ID, NOW)).toBe(false);
  });
});

describe("what is refused", () => {
  test("an expired token, at the second it expires and after", () => {
    const token = payTokenFor(ID, at(DAY));
    expect(verifyPayToken(token, at(DAY))).toBeNull();
    expect(verifyPayToken(token, at(DAY + 60_000))).toBeNull();
  });

  test("another booking's id, or a later expiry, under this token's signature", () => {
    const [payload, signature] = partsOf(payTokenFor(ID, at(DAY)));
    const seconds = Number(
      Buffer.from(payload, "base64url").toString().split("|")[1],
    );
    expect(
      verifyPayToken(`${b64(`${OTHER}|${seconds}`)}~${signature}`, NOW),
    ).toBeNull();
    expect(
      verifyPayToken(`${b64(`${ID}|${seconds + 86_400}`)}~${signature}`, NOW),
    ).toBeNull();
  });

  test("garbage of every kind, without throwing", () => {
    const good = payTokenFor(ID, at(DAY));
    const [payload, signature] = partsOf(good);
    for (const bad of [
      undefined,
      null,
      42,
      {},
      "",
      "x",
      "a~b~c",
      "a.b",
      "~",
      `${payload}~`,
      `~${signature}`,
      `${payload}~${signature}x`,
      `${payload}=~${signature}`,
      `${good}${"a".repeat(PAY_TOKEN_MAX_LENGTH)}`,
      `${b64("not|valid")}~${signature}`,
      `${b64(`${ID}|abc`)}~${signature}`,
    ]) {
      expect(verifyPayToken(bad, NOW)).toBeNull();
    }
  });

  test("another secret signs another token", () => {
    const token = payTokenFor(ID, at(DAY));
    process.env.BOOKING_CLAIM_SECRET = "another-secret";
    expect(verifyPayToken(token, NOW)).toBeNull();
    process.env.BOOKING_CLAIM_SECRET = "test-pay-secret";
    expect(verifyPayToken(token, NOW)?.bookingId).toBe(ID);
  });
});

describe("the three signed things of a booking are not interchangeable", () => {
  test("a resume token is not a pay token, nor the reverse", () => {
    const resume = resumeTokenFor(ID, NOW);
    expect(verifyPayToken(resume, NOW)).toBeNull();
    const pay = payTokenFor(ID, at(DAY));
    expect(verifyResumeToken(pay, NOW)).toBeNull();
  });

  test("a claim is not a pay token, and a pay token is not a claim", () => {
    const claim = claimFor(ID);
    expect(verifyPayToken(claim, NOW)).toBeNull();
    expect(holdsClaim(payTokenFor(ID, at(DAY)), ID)).toBe(false);
  });
});

describe("the address", () => {
  test("is the payment page in her language, on the app's origin", () => {
    const token = payTokenFor(ID, at(DAY));
    expect(payUrl("https://example.test/", "en", token)).toBe(
      `https://example.test/booking/pay/${token}`,
    );
    expect(payUrl("https://example.test", "es", token)).toBe(
      `https://example.test/es/reserva/pagar/${token}`,
    );
  });
});
