import { describe, expect, test } from "bun:test";
import { retryNote } from "./media-retry";

/**
 * What the thread says after «Reintentar» on a file that was not copied: one
 * note for each way the attempt can come out, and never a promise the code does
 * not keep (a `failed` copy is not picked up again by the cron).
 */

describe("what the attempt came to", () => {
  test("a copy that was made, or one that was final already, is saved", () => {
    expect(retryNote({ ok: true, value: { state: "stored" } })).toBe("stored");
    expect(retryNote({ ok: true, value: { state: "skipped" } })).toBe("stored");
  });

  test("a copy that did not work this time says so, and so does one that never will", () => {
    expect(retryNote({ ok: true, value: { state: "pending" } })).toBe(
      "pending",
    );
    expect(retryNote({ ok: true, value: { state: "failed" } })).toBe("failed");
    expect(retryNote({ ok: true, value: { state: "too_large" } })).toBe(
      "tooLarge",
    );
  });

  test("any refusal, a timeout and a dropped connection are one note", () => {
    for (const error of [
      "forbidden",
      "unauthenticated",
      "invalid",
      "not_found",
      "timeout",
      "failed",
      "network",
    ] as const) {
      expect(retryNote({ ok: false, error })).toBe("error");
    }
  });
});
