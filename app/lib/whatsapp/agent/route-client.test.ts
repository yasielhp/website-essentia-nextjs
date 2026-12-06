import { describe, expect, test } from "bun:test";
import {
  parseSuggestResponse,
  parseTurnResponse,
  SUGGEST_ERRORS,
  SUGGEST_ERRORS_COMPLETE,
  turnErrorOf,
  TURN_ERRORS,
  TURN_ERRORS_COMPLETE,
} from "./route-client";

/**
 * How the screen reads the two routes. The contract with the REAL routes (the
 * JSON they send, read by this) is in `screen-contract.test.ts`; here, the
 * reading itself, and above all what is NOT an answer.
 */

const usage = {
  inputTokens: 1,
  cacheReadTokens: 2,
  cacheWriteTokens: 3,
  outputTokens: 4,
  costCents: 1.5,
  sessionCostCents: 3,
  turns: 2,
  turnsLeft: 28,
  dailyCostCents: 10,
  dailyCapCents: 500,
};
const okTurn = {
  ok: true,
  message: { index: 3, text: "Hola", at: "2026-12-07T10:00:00.000Z" },
  clientIndex: 2,
  trace: { toolCalls: [] },
  usage,
};

describe("a turn", () => {
  test("the agent's line, its trace and what it cost", () => {
    const out = parseTurnResponse(JSON.stringify(okTurn));
    expect(out).toMatchObject({
      kind: "ok",
      message: { index: 3, text: "Hola" },
      clientIndex: 2,
    });
  });

  test.each([
    ["nothing", ""],
    ["a page of the platform", "<html>An error occurred</html>"],
    ["text", "FUNCTION_INVOCATION_TIMEOUT"],
    ["a list", "[]"],
    ["null", "null"],
    ["JSON with no verdict", '{"hello":1}'],
    ["a verdict that is not one", '{"ok":"yes"}'],
    [
      "an answer with no message",
      JSON.stringify({ ...okTurn, message: undefined }),
    ],
    [
      "an answer with a line that has no text",
      JSON.stringify({ ...okTurn, message: { index: 1, at: "x" } }),
    ],
    [
      "an answer with no usage",
      JSON.stringify({ ...okTurn, usage: undefined }),
    ],
    [
      "an answer with a usage of strings",
      JSON.stringify({ ...okTurn, usage: { ...usage, costCents: "1" } }),
    ],
    ["an answer with no trace", JSON.stringify({ ...okTurn, trace: null })],
  ])("%s is not an answer: it is `unknown`", (_name, text) => {
    expect(parseTurnResponse(text)).toEqual({ kind: "unknown" });
  });

  test("a failure names its error, and says what the call did and cost when it got that far", () => {
    expect(
      parseTurnResponse(
        JSON.stringify({
          ok: false,
          error: "refused",
          trace: { toolCalls: [] },
          partialText: "algo",
          usage: { costCents: 2, dailyCostCents: 12, dailyCapCents: 500 },
        }),
      ),
    ).toMatchObject({
      kind: "failed",
      error: "refused",
      trace: { toolCalls: [] },
      partialText: "algo",
      usage: { costCents: 2, dailyCostCents: 12, dailyCapCents: 500 },
    });
    expect(parseTurnResponse('{"ok":false,"error":"daily_cap"}')).toEqual({
      kind: "failed",
      error: "daily_cap",
      trace: null,
      partialText: null,
      usage: null,
    });
  });

  test("an error word nobody knows is `failed`, never repeated", () => {
    const out = parseTurnResponse(
      '{"ok":false,"error":"<script>alert(1)</script>"}',
    );
    expect(out).toMatchObject({ kind: "failed", error: "failed" });
    expect(parseTurnResponse('{"ok":false}')).toMatchObject({
      kind: "failed",
      error: "failed",
    });
  });

  test("every error the screen knows is in the list, and the lists cover the server's", () => {
    expect(TURN_ERRORS_COMPLETE).toBe(true);
    expect(SUGGEST_ERRORS_COMPLETE).toBe(true);
    expect(new Set(TURN_ERRORS).size).toBe(TURN_ERRORS.length);
    expect(new Set(SUGGEST_ERRORS).size).toBe(SUGGEST_ERRORS.length);
    expect(turnErrorOf("busy")).toBe("busy");
    expect(turnErrorOf("nope")).toBe("failed");
  });
});

const view = {
  draft: { version: 3, body: "Nuevo", saved: true },
  published: null,
  latestVersion: 3,
  working: { source: "draft", version: 3, body: "Nuevo", note: null },
  history: [],
  historyTruncated: false,
  expected: { draftVersion: 3, draftUpdatedAt: "x", latestVersion: 3 },
};
const okSuggest = {
  ok: true,
  view,
  summary: "Hecho.",
  previousBody: "Antes",
  corrections: 2,
  usage: { costCents: 3, dailyCostCents: 3, dailyCapCents: 500 },
};

describe("a suggestion", () => {
  test("the draft it saved, what it replaced, the summary and the cost", () => {
    const out = parseSuggestResponse(JSON.stringify(okSuggest));
    expect(out).toMatchObject({
      kind: "ok",
      summary: "Hecho.",
      previousBody: "Antes",
      corrections: 2,
      usage: { costCents: 3 },
    });
  });

  test.each([
    ["a platform page", "<html></html>"],
    ["no view", JSON.stringify({ ...okSuggest, view: undefined })],
    [
      "a view with no working text",
      JSON.stringify({ ...okSuggest, view: { ...view, working: {} } }),
    ],
    ["no summary", JSON.stringify({ ...okSuggest, summary: undefined })],
    ["no usage", JSON.stringify({ ...okSuggest, usage: undefined })],
  ])("%s is `unknown`", (_name, text) => {
    expect(parseSuggestResponse(text)).toEqual({ kind: "unknown" });
  });

  test("a failure names its error and, when it cost something, says how much", () => {
    expect(
      parseSuggestResponse(
        JSON.stringify({
          ok: false,
          error: "no_change",
          usage: { costCents: 3, dailyCostCents: 6, dailyCapCents: 500 },
        }),
      ),
    ).toEqual({
      kind: "failed",
      error: "no_change",
      usage: { costCents: 3, dailyCostCents: 6, dailyCapCents: 500 },
    });
    expect(parseSuggestResponse('{"ok":false,"error":"stale"}')).toEqual({
      kind: "failed",
      error: "stale",
      usage: null,
    });
    expect(parseSuggestResponse('{"ok":false,"error":"???"}')).toMatchObject({
      error: "failed",
    });
  });
});
