import { describe, expect, test } from "bun:test";
import {
  enterSends,
  REPLY_MAX,
  replyBoxState,
  replyLength,
  sendCheck,
  showsCounter,
} from "./reply-state";

const HOUR = 3_600_000;
const MIN = 60_000;

describe("the reply box", () => {
  test("open while time is left, counted down from the instant the window was read", () => {
    const window = { open: true, remainingMs: 3 * HOUR + 20 * MIN };
    expect(replyBoxState({ window, readAt: 1_000, now: 1_000 })).toEqual({
      mode: "open",
      hours: 3,
      minutes: 20,
    });
    expect(
      replyBoxState({ window, readAt: 1_000, now: 1_000 + 20 * MIN }),
    ).toEqual({ mode: "open", hours: 3, minutes: 0 });
  });

  test("it closes the moment the window ends, without asking the server", () => {
    const window = { open: true, remainingMs: 5 * MIN };
    expect(replyBoxState({ window, readAt: 0, now: 5 * MIN - 1 }).mode).toBe(
      "open",
    );
    expect(replyBoxState({ window, readAt: 0, now: 5 * MIN })).toEqual({
      mode: "closed",
      never: false,
    });
  });

  test("never reads `0 h 0 min` while open: the last seconds round up to a minute", () => {
    expect(
      replyBoxState({
        window: { open: true, remainingMs: 20_000 },
        readAt: 0,
        now: 0,
      }),
    ).toEqual({ mode: "open", hours: 0, minutes: 1 });
  });

  test("a window the server read as closed is closed, even if the clock of the screen is behind", () => {
    expect(
      replyBoxState({
        window: { open: false, remainingMs: 0 },
        readAt: 10_000,
        now: 0,
      }),
    ).toEqual({ mode: "closed", never: false });
  });

  test("a screen clock behind the instant of the read does not lengthen the window", () => {
    const state = replyBoxState({
      window: { open: true, remainingMs: 10 * MIN },
      readAt: 10_000,
      now: 0,
    });
    expect(state).toEqual({ mode: "open", hours: 0, minutes: 10 });
  });

  test("a client who never wrote has a closed box that says so", () => {
    expect(
      replyBoxState({
        window: { open: false, remainingMs: 0 },
        readAt: 0,
        now: 0,
        neverWrote: true,
      }),
    ).toEqual({ mode: "closed", never: true });
  });
});

describe("what can be sent", () => {
  const open = { mode: "open", hours: 2, minutes: 0 } as const;
  const closed = { mode: "closed", never: false } as const;

  test("the text, without the blank lines at either end", () => {
    expect(
      sendCheck({ draft: "\n\n Hola Ana \n\n", state: open, sending: false }),
    ).toEqual({ ok: true, text: " Hola Ana" });
    expect(
      sendCheck({ draft: "uno\n\ndos", state: open, sending: false }),
    ).toEqual({ ok: true, text: "uno\n\ndos" });
  });

  test("not an empty draft, not a blank one", () => {
    for (const draft of ["", "   ", "\n\n", " \n "]) {
      expect(sendCheck({ draft, state: open, sending: false })).toEqual({
        ok: false,
        reason: "empty",
      });
    }
  });

  test("not a text over the limit, counted in code points: an emoji is one", () => {
    expect(replyLength("😀".repeat(3))).toBe(3);
    expect(
      sendCheck({ draft: "😀".repeat(REPLY_MAX), state: open, sending: false })
        .ok,
    ).toBe(true);
    expect(
      sendCheck({
        draft: "a".repeat(REPLY_MAX + 1),
        state: open,
        sending: false,
      }),
    ).toEqual({ ok: false, reason: "too_long" });
  });

  test("not outside the window, not while another send is going", () => {
    expect(sendCheck({ draft: "hola", state: closed, sending: false })).toEqual(
      {
        ok: false,
        reason: "closed",
      },
    );
    expect(sendCheck({ draft: "hola", state: open, sending: true })).toEqual({
      ok: false,
      reason: "busy",
    });
  });
});

describe("the keys", () => {
  const press = (over: Partial<Parameters<typeof enterSends>[0]> = {}) =>
    enterSends({ key: "Enter", shiftKey: false, isComposing: false, ...over });

  test("Enter sends; Shift+Enter is a new line; composing is never a send; other keys are typing", () => {
    expect(press()).toBe(true);
    expect(press({ shiftKey: true })).toBe(false);
    expect(press({ altKey: true })).toBe(false);
    expect(press({ isComposing: true })).toBe(false);
    expect(press({ key: "a" })).toBe(false);
  });

  test("the counter shows only when the text is long", () => {
    expect(showsCounter(10)).toBe(false);
    expect(showsCounter(REPLY_MAX)).toBe(true);
  });
});
