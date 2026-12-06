import { describe, expect, test } from "bun:test";
import {
  clip,
  describeTrace,
  formatStamp,
  formatUsd,
  TRACE_TEXT_MAX,
} from "./screen-format";
import type { TurnTrace } from "./types";

describe("money", () => {
  test("a few cents keep three decimals, in the language of the screen", () => {
    expect(formatUsd(2.3, "en")).toBe("US$0.023");
    expect(formatUsd(2.3, "es")).toContain("0,023");
    expect(formatUsd(2.3, "es")).toContain("US$");
  });

  test("from a dollar up, two decimals; and nothing is a plain zero", () => {
    expect(formatUsd(150, "en")).toBe("US$1.50");
    expect(formatUsd(0, "en")).toBe("US$0.00");
  });

  test("a figure that is not a positive number is zero, never NaN", () => {
    for (const value of [Number.NaN, -5, Number.POSITIVE_INFINITY]) {
      expect(formatUsd(value, "en")).toBe("US$0.00");
    }
  });
});

describe("text", () => {
  test("clip keeps what fits, cuts with an ellipsis and counts code points", () => {
    expect(clip("abc", 5)).toBe("abc");
    expect(clip("abcdef", 4)).toBe("abc…");
    expect(Array.from(clip("😀".repeat(10), 4))).toHaveLength(4);
  });

  test("a stamp is the Canaries' wall clock, winter and summer", () => {
    // 23:30 UTC in December is 23:30 in the Canaries; in July it is 00:30 next day.
    expect(formatStamp("2026-12-07T23:30:00.000Z", "en")).toContain("23:30");
    expect(formatStamp("2026-07-01T23:30:00.000Z", "en")).toContain("00:30");
    expect(formatStamp("not a date", "en")).toBe("");
  });
});

describe("what a turn did", () => {
  const trace = (over: Partial<TurnTrace> = {}): TurnTrace => ({
    model: "claude-opus-5-5",
    iterations: [{} as never, {} as never],
    toolCalls: [
      {
        id: "t1",
        name: "list_services",
        input: { day: "2026-12-08" },
        result: '{"services":[]}',
        isError: false,
        latencyMs: 12,
      },
      {
        id: "t2",
        name: "my_bookings",
        input: {},
        result: "x".repeat(TRACE_TEXT_MAX + 50),
        isError: true,
        latencyMs: 3,
      },
    ],
    usage: {
      inputTokens: 100,
      cacheReadTokens: 4000,
      cacheWriteTokens: 0,
      outputTokens: 50,
    },
    costCents: 1.5,
    priceKnown: true,
    wouldHandOff: { reason: "salud" },
    fellBack: false,
    stopReason: "end_turn",
    stopCategory: null,
    latencyMs: 900,
    ...over,
  });

  test("the tools with their input and result as text, the tokens, the cost and the handoff", () => {
    const view = describeTrace(trace());
    expect(view.tools.map((tool) => tool.name)).toEqual([
      "list_services",
      "my_bookings",
    ]);
    expect(view.tools[0]).toMatchObject({
      inputText: '{\n  "day": "2026-12-08"\n}',
      resultText: '{"services":[]}',
      truncated: false,
      isError: false,
    });
    expect(view.tools[1]!.truncated).toBe(true);
    expect(Array.from(view.tools[1]!.resultText)).toHaveLength(TRACE_TEXT_MAX);
    expect(view.tools[1]!.isError).toBe(true);
    expect(view.tokens.cacheReadTokens).toBe(4000);
    expect(view.costCents).toBe(1.5);
    expect(view.handoffReason).toBe("salud");
    expect(view.iterations).toBe(2);
  });

  test("a trace with pieces missing is drawn with what it has, never throws", () => {
    const view = describeTrace({
      model: 7,
      toolCalls: [{}, null],
      usage: null,
      costCents: "x",
      wouldHandOff: { reason: 3 },
    } as unknown as TurnTrace);
    expect(view.model).toBe("");
    expect(view.tools).toHaveLength(2);
    expect(view.tools[0]).toMatchObject({
      name: "",
      resultText: "",
      isError: false,
    });
    expect(view.tokens).toEqual({
      inputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 0,
    });
    expect(view.costCents).toBe(0);
    expect(view.handoffReason).toBeNull();
    expect(describeTrace(null as unknown as TurnTrace).tools).toEqual([]);
  });

  test("an input with a cycle is drawn as nothing, not as an error", () => {
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    const view = describeTrace(
      trace({
        toolCalls: [
          {
            id: "a",
            name: "x",
            input: loop,
            result: "",
            isError: false,
            latencyMs: 0,
          },
        ],
      }),
    );
    expect(view.tools[0]!.inputText).toBe("");
  });
});
