import { describe, expect, test } from "bun:test";
import type { ApiResult, MediaAddress } from "./api";
import { MEDIA_URL_KEEP_MS } from "./media-plan";
import { createMediaResolver, MEDIA_CACHE_MAX } from "./media-url";

const address = (n: number): MediaAddress => ({
  url: `https://storage.test/file-${n}?token=t`,
  expiresIn: 60,
  mime: "image/jpeg",
  filename: null,
  inline: true,
});

function setup(answers: (ApiResult<MediaAddress> | Error)[] = []) {
  let now = 1_000;
  const asked: string[] = [];
  const gates: (() => void)[] = [];
  let n = 0;
  const resolver = createMediaResolver({
    now: () => now,
    fetchAddress: async (id) => {
      asked.push(id);
      const next = answers.shift();
      if (next instanceof Error) throw next;
      if (next) return next;
      n += 1;
      return { ok: true, value: address(n) };
    },
  });
  return {
    resolver,
    asked,
    gates,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe("the addresses of files", () => {
  test("asked once, then reused while they are good", async () => {
    const s = setup();
    const first = await s.resolver.resolve("m1");
    const second = await s.resolver.resolve("m1");
    expect(s.asked).toEqual(["m1"]);
    expect(second).toEqual(first);
    s.advance(MEDIA_URL_KEEP_MS - 1);
    await s.resolver.resolve("m1");
    expect(s.asked).toEqual(["m1"]);
  });

  test("asked again once they are no longer good: the server's 60 seconds are never relied on to the last one", async () => {
    const s = setup();
    await s.resolver.resolve("m1");
    s.advance(MEDIA_URL_KEEP_MS);
    const again = await s.resolver.resolve("m1");
    expect(s.asked).toEqual(["m1", "m1"]);
    expect(again.ok && again.value.url).toContain("file-2");
  });

  test("`fresh` skips what is kept, and replaces it", async () => {
    const s = setup();
    await s.resolver.resolve("m1");
    const fresh = await s.resolver.resolve("m1", { fresh: true });
    expect(s.asked).toEqual(["m1", "m1"]);
    const after = await s.resolver.resolve("m1");
    expect(after).toEqual(fresh);
    expect(s.asked).toHaveLength(2);
  });

  test("two screens that draw the same file at once share one request", async () => {
    const s = setup();
    const [a, b] = await Promise.all([
      s.resolver.resolve("m1"),
      s.resolver.resolve("m1"),
    ]);
    expect(s.asked).toEqual(["m1"]);
    expect(a).toEqual(b);
  });

  test("each file has its own address", async () => {
    const s = setup();
    await s.resolver.resolve("m1");
    await s.resolver.resolve("m2");
    expect(s.asked).toEqual(["m1", "m2"]);
  });

  test("a failure is never kept: the next try asks again", async () => {
    const s = setup([{ ok: false, error: "failed" }]);
    expect(await s.resolver.resolve("m1")).toEqual({
      ok: false,
      error: "failed",
    });
    const retry = await s.resolver.resolve("m1");
    expect(retry.ok).toBe(true);
    expect(s.asked).toEqual(["m1", "m1"]);
    expect(s.resolver.size()).toBe(1);
  });

  test("a request that throws is `network`, and not kept either", async () => {
    const s = setup([new Error("boom")]);
    expect(await s.resolver.resolve("m1")).toEqual({
      ok: false,
      error: "network",
    });
    expect((await s.resolver.resolve("m1")).ok).toBe(true);
  });

  test("a file that is not copied yet is not kept", async () => {
    const s = setup([{ ok: false, error: "not_stored", state: "pending" }]);
    expect(await s.resolver.resolve("m1")).toEqual({
      ok: false,
      error: "not_stored",
      state: "pending",
    });
    expect(s.resolver.size()).toBe(0);
  });

  test("an address that stopped working is forgotten", async () => {
    const s = setup();
    await s.resolver.resolve("m1");
    s.resolver.forget("m1");
    await s.resolver.resolve("m1");
    expect(s.asked).toEqual(["m1", "m1"]);
  });

  test("only so many are kept: the oldest goes first", async () => {
    const s = setup();
    for (let i = 0; i <= MEDIA_CACHE_MAX; i += 1) {
      await s.resolver.resolve(`m${i}`);
    }
    expect(s.resolver.size()).toBe(MEDIA_CACHE_MAX);
    await s.resolver.resolve("m0");
    expect(s.asked.filter((id) => id === "m0")).toHaveLength(2);
  });
});
