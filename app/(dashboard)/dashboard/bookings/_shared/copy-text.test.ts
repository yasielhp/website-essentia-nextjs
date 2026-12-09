import { describe, expect, test } from "bun:test";
import { copyText } from "./copy-text";

/**
 * «Copiado» is said only when something reported it copied: the async
 * clipboard first, then the old selection command, and a false for anything
 * else, never a throw.
 */

const URL = "https://example.test/es/pagar/abc~def";

describe("copyText", () => {
  test("the clipboard writes it: copied", async () => {
    const written: string[] = [];
    const ok = await copyText(URL, {
      clipboard: {
        writeText: async (text) => {
          written.push(text);
        },
      },
      fallback: () => {
        throw new Error("the fallback must not run");
      },
    });
    expect(ok).toBe(true);
    expect(written).toEqual([URL]);
  });

  test("the clipboard refuses, the old command copies: copied", async () => {
    const asked: string[] = [];
    const ok = await copyText(URL, {
      clipboard: {
        writeText: async () => {
          throw new Error("NotAllowedError");
        },
      },
      fallback: (text) => {
        asked.push(text);
        return true;
      },
    });
    expect(ok).toBe(true);
    expect(asked).toEqual([URL]);
  });

  test("no clipboard at all: the old command decides", async () => {
    expect(await copyText(URL, { clipboard: null, fallback: () => true })).toBe(
      true,
    );
    expect(
      await copyText(URL, { clipboard: null, fallback: () => false }),
    ).toBe(false);
  });

  test("both fail, or the old command blows up: not copied, nothing thrown", async () => {
    expect(
      await copyText(URL, {
        clipboard: {
          writeText: async () => {
            throw new Error("refused");
          },
        },
        fallback: () => false,
      }),
    ).toBe(false);
    expect(
      await copyText(URL, {
        clipboard: null,
        fallback: () => {
          throw new Error("no document");
        },
      }),
    ).toBe(false);
  });

  test("with nothing handed in and no browser, it says false", async () => {
    // bun has neither `navigator.clipboard` nor `document`.
    expect(await copyText(URL)).toBe(false);
  });
});
