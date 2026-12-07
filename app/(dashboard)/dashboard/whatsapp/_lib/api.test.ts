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

describe("the templates, the context and the conversation of a contact", () => {
  const choice = (over: Record<string, unknown> = {}) => ({
    id: "t1",
    name: "seguimos_por_aqui",
    language: "es",
    body: "Hola {{1}}",
    paramCount: 1,
    ...over,
  });
  const line = (over: Record<string, unknown> = {}) => ({
    id: "booking:1",
    at: "2026-12-10T10:00:00+00:00",
    source: "booking",
    channel: "whatsapp",
    title: "Confirmación enviada por WhatsApp",
    status: "delivered",
    ...over,
  });

  test("each goes to its own route, encoded, and the language is asked for only when it is", async () => {
    const { api: a, calls } = api(
      json({ locale: "es", templates: [], blocked: false }),
    );
    await a.templates(ID);
    await a.templates(ID, "en");
    await a.templates(ID, null);
    expect(calls.map((c) => c.url)).toEqual([
      `/api/dashboard/whatsapp/conversations/${ID}/templates`,
      `/api/dashboard/whatsapp/conversations/${ID}/templates?locale=en`,
      `/api/dashboard/whatsapp/conversations/${ID}/templates`,
    ]);
    const other = api(json({ lines: [] }));
    await other.api.context("a/b");
    expect(other.calls[0]!.url).toBe(
      "/api/dashboard/whatsapp/conversations/a%2Fb/context",
    );
    const contact = api(json({ conversationId: null }));
    await contact.api.byContact("c d");
    expect(contact.calls[0]!.url).toBe(
      "/api/dashboard/whatsapp/by-contact/c%20d",
    );
    for (const call of [...calls, ...other.calls, ...contact.calls]) {
      expect(call.init).toEqual({ cache: "no-store" });
    }
  });

  test("the templates are read as they come", async () => {
    const { api: a } = api(
      json({ locale: "en", templates: [choice()], blocked: true }),
    );
    expect(await a.templates(ID)).toEqual({
      ok: true,
      value: { locale: "en", templates: [choice()], blocked: true },
    });
  });

  test("a list of templates that is not what the route promises is a failure", async () => {
    for (const body of [
      { locale: "fr", templates: [], blocked: false },
      { locale: "es", templates: [{ id: "t" }], blocked: false },
      {
        locale: "es",
        templates: [choice({ paramCount: 1.5 })],
        blocked: false,
      },
      { locale: "es", templates: [choice({ paramCount: -1 })], blocked: false },
      { locale: "es", templates: [], blocked: "yes" },
      { locale: "es", blocked: false },
      null,
    ]) {
      const { api: a } = api(json(body));
      expect(await a.templates(ID)).toEqual({ ok: false, error: "failed" });
    }
  });

  test("the context, as it comes", async () => {
    const { api: a } = api(
      json({ lines: [line(), line({ source: "campaign", id: "campaign:2" })] }),
    );
    const result = await a.context(ID);
    expect(result.ok && result.value).toHaveLength(2);
  });

  test("a context that is not what the route promises is a failure: no line is drawn from it", async () => {
    for (const body of [
      { lines: [line({ source: "other" })] },
      { lines: [line({ channel: "sms" })] },
      { lines: [line({ status: "failed" })] },
      { lines: [line({ title: 5 })] },
      { lines: "x" },
      {},
    ]) {
      const { api: a } = api(json(body));
      expect(await a.context(ID)).toEqual({ ok: false, error: "failed" });
    }
  });

  test("the conversation of a contact, or none; an administrator's refusal is `forbidden`", async () => {
    expect(await api(json({ conversationId: ID })).api.byContact("c")).toEqual({
      ok: true,
      value: { conversationId: ID },
    });
    expect(
      await api(json({ conversationId: null })).api.byContact("c"),
    ).toEqual({ ok: true, value: { conversationId: null } });
    expect(await api(json({ conversationId: 7 })).api.byContact("c")).toEqual({
      ok: false,
      error: "failed",
    });
    expect(await api(json({ conversationId: "" })).api.byContact("c")).toEqual({
      ok: false,
      error: "failed",
    });
    expect(
      await api(json({ error: "forbidden" }, 403)).api.byContact("c"),
    ).toEqual({ ok: false, error: "forbidden" });
  });
});

describe("copying a file again", () => {
  test("it is a POST to the file's own route, never cached, and the state comes back", async () => {
    const { api: a, calls } = api(json({ state: "stored" }));
    expect(await a.retryMedia("x y")).toEqual({
      ok: true,
      value: { state: "stored" },
    });
    expect(calls[0]!.url).toBe("/api/dashboard/whatsapp/media/x%20y/retry");
    expect(calls[0]!.init).toEqual({ method: "POST", cache: "no-store" });
  });

  test("each state the route can answer is accepted, and nothing else", async () => {
    for (const state of [
      "stored",
      "pending",
      "failed",
      "too_large",
      "skipped",
    ] as const) {
      expect(await api(json({ state })).api.retryMedia("m")).toEqual({
        ok: true,
        value: { state },
      });
    }
    for (const body of [{ state: "weird" }, { state: 7 }, {}, null, "x"]) {
      expect(await api(json(body)).api.retryMedia("m")).toEqual({
        ok: false,
        error: "failed",
      });
    }
  });

  test("a refusal is its key, and a connection that dropped is `network`", async () => {
    expect(
      await api(json({ error: "forbidden" }, 403)).api.retryMedia("m"),
    ).toEqual({ ok: false, error: "forbidden" });
    expect(
      await api(json({ error: "not_found" }, 404)).api.retryMedia("m"),
    ).toEqual({ ok: false, error: "not_found" });
    expect(
      await api(json({ error: "timeout" }, 504)).api.retryMedia("m"),
    ).toEqual({ ok: false, error: "timeout" });
    expect(await api(new Error("offline")).api.retryMedia("m")).toEqual({
      ok: false,
      error: "network",
    });
  });
});
