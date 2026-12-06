import { describe, expect, test } from "bun:test";
import { createInboxApi, type FetchLike } from "./api";

/**
 * What the screen does with the routes' answers, with a fake `fetch`: every
 * request is recorded, an answer that is not what the routes promise is a
 * failure and never reaches the screen, and a refusal is `forbidden`.
 */

const ID = "3f1c2b8e-5a47-4d0e-9a52-7b6f0c1d2e34";

const summary = (over: Record<string, unknown> = {}) => ({
  id: ID,
  displayName: "Ana",
  phone: "+34600112233",
  contact: null,
  preview: "Hola",
  lastMessageAt: "2026-12-10T10:00:00+00:00",
  lastMessageDirection: "in",
  unreadCount: 2,
  unansweredSince: null,
  status: "open",
  window: { open: true, remainingMs: 1000 },
  ...over,
});

const message = (over: Record<string, unknown> = {}) => ({
  id: "m1",
  direction: "in",
  author: "client",
  kind: "text",
  text: "Hola",
  media: null,
  status: "received",
  error: null,
  at: "2026-12-10T10:00:00+00:00",
  ...over,
});

function api(answer: Response | Error | ((url: string) => Response)) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetcher: FetchLike = async (url, init) => {
    calls.push({ url, init });
    if (answer instanceof Error) throw answer;
    return typeof answer === "function" ? answer(url) : answer.clone();
  };
  return { api: createInboxApi(fetcher), calls };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

describe("the requests", () => {
  test("none is cached, each goes to its route, and the query is encoded", async () => {
    const { api: a, calls } = api(
      json({ conversations: [], nextCursor: null }),
    );
    await a.conversations({
      filter: "all",
      q: "  Ana & Luis ",
      cursor: "a+b/c=",
    });
    expect(calls[0]!.url).toBe(
      "/api/dashboard/whatsapp/conversations?filter=all&q=Ana+%26+Luis&cursor=a%2Bb%2Fc%3D",
    );
    expect(calls[0]!.init).toEqual({ cache: "no-store" });
    await a.conversations({ filter: "unanswered", q: "   ", cursor: null });
    expect(calls[1]!.url).toBe(
      "/api/dashboard/whatsapp/conversations?filter=unanswered",
    );
  });

  test("the thread and the file are asked for by id, encoded", async () => {
    const { api: a, calls } = api(json({}));
    await a.thread("a/b?c");
    await a.mediaUrl("x y");
    expect(calls.map((c) => c.url)).toEqual([
      "/api/dashboard/whatsapp/conversations/a%2Fb%3Fc/messages",
      "/api/dashboard/whatsapp/media/x%20y",
    ]);
  });
});

describe("what comes back", () => {
  test("the counts", async () => {
    const { api: a } = api(json({ unread: 3, unanswered: 1 }));
    expect(await a.summary()).toEqual({
      ok: true,
      value: { unread: 3, unanswered: 1 },
    });
  });

  test("a page of conversations, and the thread, are read as they come", async () => {
    const page = api(json({ conversations: [summary()], nextCursor: "next" }));
    const read = await page.api.conversations({ filter: "all" });
    expect(read.ok && read.value.nextCursor).toBe("next");
    expect(read.ok && read.value.conversations[0]!.id).toBe(ID);

    const thread = api(
      json({
        conversation: summary(),
        messages: [message()],
        hasEarlier: true,
      }),
    );
    const t = await thread.api.thread(ID);
    expect(t.ok && t.value.hasEarlier).toBe(true);
    expect(t.ok && t.value.messages).toHaveLength(1);
  });

  test("the address of a file, and nothing but an https one", async () => {
    const ok = api(
      json({
        url: "https://storage.test/x?token=t",
        expiresIn: 60,
        mime: "image/jpeg",
        filename: null,
        inline: true,
      }),
    );
    expect(await ok.api.mediaUrl("m")).toEqual({
      ok: true,
      value: {
        url: "https://storage.test/x?token=t",
        expiresIn: 60,
        mime: "image/jpeg",
        filename: null,
        inline: true,
      },
    });
    for (const url of [
      "http://storage.test/x",
      "javascript:alert(1)",
      "data:text/html,<script>",
      "//evil.test/x",
      "",
    ]) {
      const bad = api(json({ url, inline: true }));
      expect(await bad.api.mediaUrl("m")).toEqual({
        ok: false,
        error: "failed",
      });
    }
  });
});

describe("what is not what the routes promise", () => {
  test("a body of the wrong shape is a failure, however 200 it was", async () => {
    for (const body of [
      null,
      [],
      "text",
      { conversations: "no", nextCursor: null },
      { conversations: [{ id: 1 }], nextCursor: null },
      { conversations: [summary({ window: null })], nextCursor: null },
      { conversations: [summary({ status: "weird" })], nextCursor: null },
      { conversations: [summary({ unreadCount: -1 })], nextCursor: null },
    ]) {
      const { api: a } = api(json(body));
      expect(await a.conversations({ filter: "all" })).toEqual({
        ok: false,
        error: "failed",
      });
    }
    const bad = api(json({ conversation: summary(), messages: [{ id: "m" }] }));
    expect(await bad.api.thread(ID)).toEqual({ ok: false, error: "failed" });
    const counts = api(json({ unread: "3", unanswered: 0 }));
    expect(await counts.api.summary()).toEqual({ ok: false, error: "failed" });
  });

  test("an answer that is not JSON (a gateway's page) is a failure", async () => {
    const { api: a } = api(
      new Response("<html>Bad gateway</html>", { status: 502 }),
    );
    expect(await a.summary()).toEqual({ ok: false, error: "failed" });
    const ok = api(new Response("<html></html>", { status: 200 }));
    expect(await ok.api.summary()).toEqual({ ok: false, error: "failed" });
  });

  test("a dropped connection is `network`, and never throws", async () => {
    const { api: a } = api(new TypeError("fetch failed"));
    expect(await a.summary()).toEqual({ ok: false, error: "network" });
  });
});

describe("the refusals", () => {
  test("a 403 is `forbidden`, whatever the body says: this account may not read the inbox", async () => {
    for (const body of [{ error: "forbidden" }, {}, { error: "whatever" }]) {
      const { api: a } = api(json(body, 403));
      expect(await a.summary()).toEqual({ ok: false, error: "forbidden" });
    }
  });

  test("a 401 is not final: it is what a request gets when no token could be sent or the Auth server could not be asked, so it is `unauthenticated` and not `forbidden`", async () => {
    for (const body of [{ error: "forbidden" }, {}, null]) {
      const { api: a } = api(json(body, 401));
      expect(await a.summary()).toEqual({
        ok: false,
        error: "unauthenticated",
      });
    }
  });

  test("the keys of the routes are kept, any other word is a plain failure", async () => {
    for (const [status, key] of [
      [400, "invalid"],
      [404, "not_found"],
      [504, "timeout"],
      [500, "failed"],
    ] as const) {
      const { api: a } = api(json({ error: key }, status));
      expect(await a.thread(ID)).toEqual({ ok: false, error: key });
    }
    const odd = api(json({ error: "relation x does not exist" }, 500));
    expect(await odd.api.thread(ID)).toEqual({ ok: false, error: "failed" });
  });

  test("a file not copied says where its copy stands", async () => {
    const { api: a } = api(
      json({ error: "not_stored", state: "pending" }, 409),
    );
    expect(await a.mediaUrl("m")).toEqual({
      ok: false,
      error: "not_stored",
      state: "pending",
    });
    const odd = api(json({ error: "not_stored", state: "weird" }, 409));
    expect(await odd.api.mediaUrl("m")).toEqual({
      ok: false,
      error: "not_stored",
    });
  });
});
