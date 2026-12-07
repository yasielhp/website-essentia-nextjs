import { describe, expect, test } from "bun:test";
import {
  badInput,
  badModalReducer,
  checkExpected,
  CLOSED_MODAL,
  countChars,
  EXPECTED_TEXT_MAX,
  expectedView,
  goodInput,
  RATE_PROBLEMS,
  rateOutcome,
  RATING_NOTE_MAX,
  RATING_REASONS,
  type BadModal,
  type LineRating,
} from "./rating-state";
import {
  EXPECTED_TEXT_MAX as SERVER_EXPECTED,
  FEEDBACK_NOTE_MAX,
} from "./feedback";
import { FEEDBACK_REASONS } from "./types";
import type { RateReply } from "./feedback";

describe("what the window says before the server does", () => {
  test("the limits are the server's", () => {
    expect(EXPECTED_TEXT_MAX).toBe(SERVER_EXPECTED);
    expect(RATING_NOTE_MAX).toBe(FEEDBACK_NOTE_MAX);
    expect(RATING_REASONS).toEqual(FEEDBACK_REASONS);
  });

  test("characters are counted as the database counts them", () => {
    expect(countChars("hola")).toBe(4);
    expect(countChars("a\r\nb")).toBe(3);
    expect(countChars("😀😀")).toBe(2);
  });

  test("it is trimmed first, then it must be 1 to 2000 characters of plain text", () => {
    expect(checkExpected("  Hola.  ")).toEqual({ ok: true, text: "Hola." });
    expect(checkExpected("   ")).toEqual({ ok: false, problem: "empty" });
    expect(checkExpected("")).toEqual({ ok: false, problem: "empty" });
    expect(checkExpected("a".repeat(2000)).ok).toBe(true);
    expect(checkExpected("a".repeat(2001))).toEqual({
      ok: false,
      problem: "too_long",
    });
    // Padding does not count against the limit, as on the server.
    expect(checkExpected(` ${"a".repeat(2000)} `).ok).toBe(true);
    expect(checkExpected("mal\u0000texto")).toEqual({
      ok: false,
      problem: "characters",
    });
    // A line break is allowed: a WhatsApp reply has them.
    expect(checkExpected("uno\ndos").ok).toBe(true);
  });
});

describe("what is sent", () => {
  test("«Bien» carries nothing but an optional note", () => {
    expect(goodInput("s", 3)).toEqual({
      sessionId: "s",
      messageIndex: 3,
      rating: "good",
    });
    expect(goodInput("s", 3, "  ")).toEqual({
      sessionId: "s",
      messageIndex: 3,
      rating: "good",
    });
    expect(goodInput("s", 3, " Justo así ")).toEqual({
      sessionId: "s",
      messageIndex: 3,
      rating: "good",
      note: "Justo así",
    });
  });

  test("«Mal» carries the correction, trimmed, and the reason when there is one", () => {
    expect(badInput("s", 1, "  Debía decir X.  ", "")).toEqual({
      sessionId: "s",
      messageIndex: 1,
      rating: "bad",
      expectedText: "Debía decir X.",
    });
    expect(badInput("s", 1, "X", "tone", "nota")).toEqual({
      sessionId: "s",
      messageIndex: 1,
      rating: "bad",
      expectedText: "X",
      reason: "tone",
      note: "nota",
    });
  });

  test("nothing that decides what is stored is ever sent", () => {
    for (const input of [
      goodInput("s", 1, "n"),
      badInput("s", 1, "x", "tone", "n"),
    ]) {
      for (const key of [
        "source",
        "status",
        "created_by",
        "promptVersion",
        "context",
        "transcript",
      ]) {
        expect(input).not.toHaveProperty(key);
      }
    }
  });
});

const saved = (over: Partial<LineRating> = {}): RateReply => ({
  ok: true,
  feedback: {
    id: "f",
    sessionId: "s",
    messageIndex: 1,
    rating: "bad",
    expectedText: "X",
    reason: "tone",
    note: null,
    promptVersion: 1,
    source: "playground",
    status: "open",
    createdBy: "u",
    mine: true,
    createdAt: "2026-12-07T10:00:00.000Z",
    ...over,
  } as never,
});

describe("what an answer becomes", () => {
  test("a saved rating is what the server says it saved", () => {
    expect(rateOutcome(saved())).toEqual({
      kind: "saved",
      rating: { rating: "bad", expectedText: "X", reason: "tone", note: null },
    });
  });

  test("a refusal of the text is said as the problem with the text", () => {
    for (const reason of ["empty", "too_long", "characters"] as const) {
      expect(
        rateOutcome({
          ok: false,
          error: "invalid",
          field: "expectedText",
          reason,
        }),
      ).toEqual({ kind: "problem", problem: reason });
    }
    expect(
      rateOutcome({
        ok: false,
        error: "invalid",
        field: "note",
        reason: "too_long",
      }),
    ).toEqual({ kind: "problem", problem: "too_long" });
    expect(
      rateOutcome({ ok: false, error: "invalid", field: "rating" }),
    ).toEqual({
      kind: "problem",
      problem: "invalid",
    });
  });

  test("the rest are named, and anything else is `failed`", () => {
    for (const error of [
      "forbidden",
      "not_found",
      "not_rateable",
      "timeout",
    ] as const) {
      expect(rateOutcome({ ok: false, error })).toEqual({
        kind: "problem",
        problem: error,
      });
    }
    expect(rateOutcome({ ok: false, error: "failed" })).toEqual({
      kind: "problem",
      problem: "failed",
    });
  });

  test("every problem is one the window has a sentence for", () => {
    expect(RATE_PROBLEMS).toContain("empty");
    expect(new Set(RATE_PROBLEMS).size).toBe(RATE_PROBLEMS.length);
  });
});

describe("the window", () => {
  const open = (existing?: LineRating | null): BadModal =>
    badModalReducer(CLOSED_MODAL, { type: "open", messageIndex: 5, existing });

  test("it opens empty on the line, and closed it is nothing", () => {
    expect(open()).toMatchObject({
      messageIndex: 5,
      text: "",
      reason: "",
      saving: false,
    });
    expect(CLOSED_MODAL.messageIndex).toBeNull();
  });

  test("changing a «Mal» starts from what was written; changing a «Bien» starts empty", () => {
    expect(
      open({
        rating: "bad",
        expectedText: "Antes",
        reason: "tone",
        note: null,
      }),
    ).toMatchObject({ text: "Antes", reason: "tone" });
    expect(
      open({ rating: "good", expectedText: null, reason: null, note: "n" }),
    ).toMatchObject({ text: "", reason: "" });
  });

  test("Cancel and Escape save nothing: closing leaves the window as if it never opened", () => {
    let state = open();
    state = badModalReducer(state, { type: "text", text: "algo" });
    expect(badModalReducer(state, { type: "close" })).toEqual(CLOSED_MODAL);
  });

  test("while it saves, typing and closing are not honoured", () => {
    let state = badModalReducer(open(), { type: "text", text: "algo" });
    state = badModalReducer(state, { type: "submit" });
    expect(state.saving).toBe(true);
    expect(badModalReducer(state, { type: "text", text: "otro" })).toBe(state);
    expect(badModalReducer(state, { type: "reason", reason: "tone" })).toBe(
      state,
    );
    expect(badModalReducer(state, { type: "close" })).toBe(state);
  });

  test("a save that landed closes the window, even while it was saving", () => {
    let state = badModalReducer(open(), { type: "text", text: "algo" });
    state = badModalReducer(state, { type: "submit" });
    expect(badModalReducer(state, { type: "saved" })).toEqual(CLOSED_MODAL);
  });

  test("a problem keeps the text and frees the window; typing again clears it", () => {
    let state = badModalReducer(open(), { type: "text", text: "algo" });
    state = badModalReducer(state, { type: "submit" });
    state = badModalReducer(state, { type: "problem", problem: "timeout" });
    expect(state).toMatchObject({
      saving: false,
      problem: "timeout",
      text: "algo",
    });
    state = badModalReducer(state, { type: "text", text: "algo más" });
    expect(state.problem).toBeNull();
  });

  test("the counter, the problem and whether Save is on", () => {
    const at = (text: string) =>
      expectedView({ ...CLOSED_MODAL, messageIndex: 1, text });
    expect(at("")).toMatchObject({
      count: 0,
      problem: "empty",
      canSubmit: false,
    });
    expect(at("   ")).toMatchObject({ problem: "empty", canSubmit: false });
    expect(at("Hola")).toMatchObject({
      count: 4,
      problem: null,
      canSubmit: true,
    });
    expect(at("a".repeat(2001))).toMatchObject({
      over: true,
      canSubmit: false,
    });
    expect(
      expectedView({
        ...CLOSED_MODAL,
        messageIndex: 1,
        text: "Hola",
        saving: true,
      }).canSubmit,
    ).toBe(false);
  });
});
