import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { claimFor, holdsClaim } from "./draft-claim";
import {
  RESUME_TOKEN_MAX_LENGTH,
  RESUME_TOKEN_TTL_MS,
  resumeTokenFor,
  resumeUrl,
  verifyResumeToken,
} from "./resume-token";

/**
 * The link of the «payment not completed» email. The secret is the claim
 * cookie's; the tests set their own and put back whatever was there.
 */

const ID = "0f8b6c1e-3d2a-4b5c-9e7f-1a2b3c4d5e6f";
const OTHER = "11111111-2222-4333-8444-555555555555";
const NOW = new Date("2026-12-06T12:00:00Z");
const later = (ms: number) => new Date(NOW.getTime() + ms);

const saved = process.env.BOOKING_CLAIM_SECRET;
beforeAll(() => {
  process.env.BOOKING_CLAIM_SECRET = "test-resume-secret";
});
afterAll(() => {
  if (saved === undefined) delete process.env.BOOKING_CLAIM_SECRET;
  else process.env.BOOKING_CLAIM_SECRET = saved;
});

const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64url");
const partsOf = (token: string) => token.split(".") as [string, string];

describe("a token made here", () => {
  test("names its booking, in lower case, until 72 hours after it was made", () => {
    const token = resumeTokenFor(ID.toUpperCase(), NOW);
    expect(verifyResumeToken(token, NOW)).toBe(ID);
    expect(verifyResumeToken(token, later(RESUME_TOKEN_TTL_MS - 1000))).toBe(
      ID,
    );
    expect(RESUME_TOKEN_TTL_MS).toBe(72 * 60 * 60 * 1000);
  });

  test("is base64url and a dot, short enough for any address", () => {
    const token = resumeTokenFor(ID, NOW);
    expect(token).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(token.length).toBeLessThan(RESUME_TOKEN_MAX_LENGTH);
  });

  test("refuses to sign something that is not a booking id", () => {
    expect(() => resumeTokenFor("not-an-id", NOW)).toThrow();
  });
});

describe("what is refused", () => {
  test("an expired token, at the second it expires and after", () => {
    const token = resumeTokenFor(ID, NOW);
    expect(verifyResumeToken(token, later(RESUME_TOKEN_TTL_MS))).toBeNull();
    expect(
      verifyResumeToken(token, later(RESUME_TOKEN_TTL_MS + 60_000)),
    ).toBeNull();
  });

  test("another booking's id under this token's signature", () => {
    const [payload, signature] = partsOf(resumeTokenFor(ID, NOW));
    const expiry = Buffer.from(payload, "base64url").toString().split("|")[1];
    expect(
      verifyResumeToken(`${b64(`${OTHER}|${expiry}`)}.${signature}`, NOW),
    ).toBeNull();
  });

  test("a later expiry under this token's signature", () => {
    const [payload, signature] = partsOf(resumeTokenFor(ID, NOW));
    const expiry = Number(
      Buffer.from(payload, "base64url").toString().split("|")[1],
    );
    expect(
      verifyResumeToken(`${b64(`${ID}|${expiry + 86_400}`)}.${signature}`, NOW),
    ).toBeNull();
  });

  test("a signature changed by one character", () => {
    const [payload, signature] = partsOf(resumeTokenFor(ID, NOW));
    const flipped = (signature[0] === "A" ? "B" : "A") + signature.slice(1);
    expect(verifyResumeToken(`${payload}.${flipped}`, NOW)).toBeNull();
  });

  test("a token signed with another secret", () => {
    const token = resumeTokenFor(ID, NOW);
    process.env.BOOKING_CLAIM_SECRET = "another-secret";
    try {
      expect(verifyResumeToken(token, NOW)).toBeNull();
    } finally {
      process.env.BOOKING_CLAIM_SECRET = "test-resume-secret";
    }
  });

  test("a booking claim is not a resume token, and a resume signature is not a claim", () => {
    // The claim cookie's own entry, as it is: `<id>.<signature>`.
    expect(verifyResumeToken(claimFor(ID), NOW)).toBeNull();
    // The claim's signature on a resume payload.
    const claimSignature = claimFor(ID).split(".")[1]!;
    const [payload, resumeSignature] = partsOf(resumeTokenFor(ID, NOW));
    expect(verifyResumeToken(`${payload}.${claimSignature}`, NOW)).toBeNull();
    // The resume signature where a claim is expected.
    expect(holdsClaim(`${ID}.${resumeSignature}`, ID)).toBe(false);
  });

  test("anything malformed or empty, without throwing", () => {
    const token = resumeTokenFor(ID, NOW);
    const [payload, signature] = partsOf(token);
    for (const bad of [
      "",
      ".",
      "abc",
      `${payload}.`,
      `.${signature}`,
      `${token}.extra`,
      `${payload}.${signature}=`,
      `${payload}+.${signature}`,
      `${b64(`${ID}|abc`)}.${signature}`,
      `${b64(`${ID}`)}.${signature}`,
      `${b64(`not-a-uuid-at-all-not-a-uuid-at-all|1`)}.${signature}`,
      `${b64(`${ID}|${"9".repeat(13)}`)}.${signature}`,
      "x".repeat(RESUME_TOKEN_MAX_LENGTH + 1),
      `${payload}.${signature}`.replace(".", ".."),
    ]) {
      expect({ bad, id: verifyResumeToken(bad, NOW) }).toEqual({
        bad,
        id: null,
      });
    }
    for (const notText of [null, undefined, 42, {}, [token]]) {
      expect(verifyResumeToken(notText, NOW)).toBeNull();
    }
  });
});

describe("resumeUrl", () => {
  test("the booking page in the language of the email, with the token", () => {
    expect(resumeUrl("https://essentia.test", "es", "abc.def")).toBe(
      "https://essentia.test/es/reserva?resume=abc.def",
    );
    expect(resumeUrl("https://essentia.test/", "en", "abc.def")).toBe(
      "https://essentia.test/booking?resume=abc.def",
    );
  });
});
