import { describe, expect, test } from "bun:test";
import { createReplySource, whenSettled, type FetchLike } from "./reply-source";

const GOOD = {
  show: true,
  version: "9cf0b4a2d78a419c",
  delayMs: 5000,
  kind: "button" as const,
  code: null,
  discount: null,
  href: null,
  text: {
    topLine: "",
    eyebrow: "",
    title: "Hola",
    body: "",
    button: "Reservar",
    fineprint: "",
  },
};

const answering = (body: unknown, ok = true) => {
  const calls: { url: string; init: unknown }[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return { ok, json: async () => body };
  };
  return { fetchImpl, calls };
};

describe("asking the route", () => {
  test("once per language per page view, however many ask, and the ask carries no cookies", async () => {
    const { fetchImpl, calls } = answering(GOOD);
    const source = createReplySource(fetchImpl);
    const [a, b] = await Promise.all([source.load("es"), source.load("es")]);
    await source.load("es");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("/api/promo-modal?locale=es");
    expect(calls[0]!.init).toEqual({
      headers: { Accept: "application/json" },
      credentials: "omit",
    });
    expect(a).toEqual(GOOD);
    expect(b).toEqual(GOOD);
    // Another language is another ask.
    await source.load("en");
    expect(calls).toHaveLength(2);
    expect(calls[1]!.url).toBe("/api/promo-modal?locale=en");
  });

  test("what comes back is read defensively: a reply that is not the shape is no window", async () => {
    const { fetchImpl } = answering({ show: true, nonsense: 1 });
    expect(await createReplySource(fetchImpl).load("es")).toEqual({
      show: false,
    });
  });

  test("an answer that is not ok is no window, and is NOT kept: the next ask tries again", async () => {
    let ok = false;
    let calls = 0;
    const source = createReplySource(async () => {
      calls += 1;
      return { ok, json: async () => GOOD };
    });
    expect(await source.load("es")).toEqual({ show: false });
    ok = true;
    expect(await source.load("es")).toEqual(GOOD);
    expect(calls).toBe(2);
    // The good one is kept.
    await source.load("es");
    expect(calls).toBe(2);
  });

  test("a network that fails, or a body that is not JSON, is no window and is not kept either", async () => {
    let mode: "network" | "json" | "fine" = "network";
    let calls = 0;
    const source = createReplySource(async () => {
      calls += 1;
      if (mode === "network") throw new Error("offline");
      return {
        ok: true,
        json: async () => {
          if (mode === "json") throw new Error("not json");
          return GOOD;
        },
      };
    });
    expect(await source.load("es")).toEqual({ show: false });
    mode = "json";
    expect(await source.load("es")).toEqual({ show: false });
    mode = "fine";
    expect(await source.load("es")).toEqual(GOOD);
    expect(calls).toBe(3);
  });
});

describe("what is done with the answer", () => {
  test("it is handed over when it comes", async () => {
    const seen: number[] = [];
    whenSettled(Promise.resolve(7), (value) => seen.push(value));
    await Promise.resolve();
    expect(seen).toEqual([7]);
  });

  test("and NOT to a component that went before it came: the cancel is respected", async () => {
    const seen: number[] = [];
    let resolve!: (value: number) => void;
    const slow = new Promise<number>((r) => (resolve = r));
    const cancel = whenSettled(slow, (value) => seen.push(value));
    cancel();
    resolve(7);
    await slow;
    await Promise.resolve();
    expect(seen).toEqual([]);
  });
});
