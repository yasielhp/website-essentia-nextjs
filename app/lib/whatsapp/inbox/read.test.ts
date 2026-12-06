import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";
import { adminHarness, fakeStorage } from "./admin-harness";
import { encodeCursor } from "./cursor";
import { fakeInboxDb, uuid, type Row } from "./fake-inbox-db";
import { STUCK_SENDING_MS, UNCONFIRMED_MARK } from "./delivery";

/**
 * What the dashboard reads of the inbox, run for real through its door with
 * the session check, the database and the storage replaced. What matters: who
 * may read (administrators, before anything is read), a list that pages
 * without gaps or repeats, a search that cannot be turned into a filter, the
 * window judged at the call's own instant, counts that are what the sound and
 * the badge need, and a file address given only for a file that is really
 * there.
 */

const harness = adminHarness();
const { state } = harness;
let read: typeof import("./read");
let quiet: ReturnType<typeof spyOn> | undefined;

const NOW = new Date("2026-12-07T10:00:00.000Z");
const clock = () => NOW;
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const MIN = 60_000;
const HOUR = 3_600_000;

let tables: {
  whatsapp_conversations: Row[];
  whatsapp_messages: Row[];
  contacts: Row[];
};
let log: ReturnType<typeof fakeInboxDb>["log"];

function conversation(n: number, over: Row = {}): Row {
  return {
    id: uuid(100 + n),
    phone: `+3460000${String(1000 + n)}`,
    contact_id: null,
    profile_name: null,
    status: "open",
    handler: "team",
    last_inbound_at: ago(n * MIN),
    last_message_at: ago(n * MIN),
    last_message_preview: `mensaje ${n}`,
    last_message_direction: "in",
    unread_count: 1,
    unanswered_since: ago(n * MIN),
    alerted_at: null,
    created_at: ago(2 * HOUR),
    updated_at: ago(n * MIN),
    ...over,
  };
}

function message(n: number, conversationId: string, over: Row = {}): Row {
  return {
    id: uuid(500 + n),
    conversation_id: conversationId,
    direction: "in",
    author: "client",
    author_user_id: null,
    kind: "text",
    body: `texto ${n}`,
    media: null,
    provider_id: `wamid.${n}`,
    reply_to_provider_id: null,
    status: "received",
    error: null,
    sent_at: ago((100 - n) * MIN),
    created_at: ago((100 - n) * MIN),
    ...over,
  };
}

function load(
  data: Partial<typeof tables> = {},
  options: Parameters<typeof fakeInboxDb>[1] = {},
) {
  tables = {
    whatsapp_conversations: [],
    whatsapp_messages: [],
    contacts: [],
    ...data,
  };
  const made = fakeInboxDb(tables, { now: clock, ...options });
  log = made.log;
  state.database = made.db;
}

beforeAll(async () => {
  await harness.install();
  read = await import("./read");
});

afterAll(() => harness.restore());

beforeEach(() => {
  harness.reset();
  quiet?.mockRestore();
  quiet = spyOn(console, "error").mockImplementation(() => {});
  state.storage = fakeStorage().storage;
  load();
});

const ids = (reply: { ok: true; conversations: { id: string }[] }) =>
  reply.conversations.map((c) => c.id);

describe("who may read", () => {
  test("only an administrator, and nothing is read for anybody else", async () => {
    load({ whatsapp_conversations: [conversation(1)] });
    for (const role of ["staff", "partner", "client", null]) {
      harness.reset();
      state.role = role;
      const calls = [
        await read.listConversations("token", {}, { clock }),
        await read.readThread(
          "token",
          { conversationId: uuid(101) },
          { clock },
        ),
        await read.readInboxCounts("token", { clock }),
        await read.signMediaUrl("token", uuid(500), { clock }),
      ];
      for (const reply of calls) {
        expect(reply).toEqual({ ok: false, error: "forbidden" });
      }
    }
    expect(log).toHaveLength(0);
    expect(state.clientMade).toBe(false);
  });

  test("no token, or an empty one, is the same answer and never reaches the door: the cookie fallback of Server Actions cannot authenticate a read", async () => {
    load({ whatsapp_conversations: [conversation(1)] });
    for (const token of [null, "", "   "]) {
      const calls = [
        await read.listConversations(token, {}, { clock }),
        await read.readThread(token, { conversationId: uuid(101) }, { clock }),
        await read.readInboxCounts(token, { clock }),
        await read.signMediaUrl(token, uuid(500), { clock }),
      ];
      for (const reply of calls) {
        expect(reply).toEqual({ ok: false, error: "forbidden" });
      }
    }
    // The session check was never asked (it would have read the cookie) and
    // the database client was never made.
    expect(state.asked).toHaveLength(0);
    expect(state.clientMade).toBe(false);
    expect(log).toHaveLength(0);
  });

  test("the role is asked before a bad input is even looked at", async () => {
    state.role = "staff";
    expect(await read.listConversations("t", { filter: "nope" })).toEqual({
      ok: false,
      error: "forbidden",
    });
  });
});

describe("the list", () => {
  test("«unanswered» is the open conversations with a message of hers nobody answered, newest first", async () => {
    load({
      whatsapp_conversations: [
        conversation(3),
        conversation(1),
        conversation(2, { unanswered_since: null }),
        conversation(4, { status: "closed" }),
      ],
    });
    const reply = await read.listConversations(
      "t",
      { filter: "unanswered" },
      { clock },
    );
    expect(reply.ok && ids(reply)).toEqual([uuid(101), uuid(103)]);
  });

  test("«unanswered» is the default", async () => {
    load({
      whatsapp_conversations: [
        conversation(1),
        conversation(2, { unanswered_since: null }),
      ],
    });
    const reply = await read.listConversations("t", undefined, { clock });
    expect(reply.ok && ids(reply)).toEqual([uuid(101)]);
  });

  test("«all» is every open conversation and «closed» the closed ones", async () => {
    load({
      whatsapp_conversations: [
        conversation(1),
        conversation(2, { unanswered_since: null }),
        conversation(3, { status: "closed" }),
      ],
    });
    const all = await read.listConversations("t", { filter: "all" }, { clock });
    expect(all.ok && ids(all)).toEqual([uuid(101), uuid(102)]);
    const closed = await read.listConversations(
      "t",
      { filter: "closed" },
      { clock },
    );
    expect(closed.ok && ids(closed)).toEqual([uuid(103)]);
  });

  test("each one says who it is, what was last said, how many are unread and whether she can be answered freely", async () => {
    load({
      whatsapp_conversations: [
        conversation(1, {
          contact_id: uuid(7),
          profile_name: "Ana WA",
          unread_count: 3,
          last_inbound_at: ago(23 * HOUR + 30 * MIN),
        }),
        conversation(2, {
          profile_name: "Luis WA",
          last_inbound_at: ago(25 * HOUR),
        }),
        conversation(3),
      ],
      contacts: [{ id: uuid(7), first_name: "Ana", last_name: "Pérez" }],
    });
    const reply = await read.listConversations(
      "t",
      { filter: "all" },
      { clock },
    );
    if (!reply.ok) throw new Error("expected a list");
    const [ana, luis, nameless] = reply.conversations;
    expect(ana).toMatchObject({
      id: uuid(101),
      displayName: "Ana Pérez",
      contact: { id: uuid(7), name: "Ana Pérez" },
      preview: "mensaje 1",
      unreadCount: 3,
      status: "open",
      lastMessageDirection: "in",
    });
    // 23 h 30 min after her message: half an hour is left.
    expect(ana!.window).toEqual({ open: true, remainingMs: 30 * MIN });
    // Her WhatsApp name when no contact has the number; closed past 24 h.
    expect(luis).toMatchObject({ displayName: "Luis WA", contact: null });
    expect(luis!.window).toEqual({ open: false, remainingMs: 0 });
    // Neither a contact nor a profile name: the number.
    expect(nameless!.displayName).toBe(nameless!.phone);
  });

  test("what is sent to the screen has no storage path, no provider id, no author id", async () => {
    load({ whatsapp_conversations: [conversation(1)] });
    const reply = await read.listConversations("t", {}, { clock });
    expect(JSON.stringify(reply)).not.toMatch(
      /provider|author_user|handler|alerted/,
    );
    if (reply.ok) {
      expect(Object.keys(reply.conversations[0]!).sort()).toEqual(
        [
          "contact",
          "displayName",
          "id",
          "lastMessageAt",
          "lastMessageDirection",
          "phone",
          "preview",
          "status",
          "unansweredSince",
          "unreadCount",
          "window",
        ].sort(),
      );
    }
  });

  test("it pages, newest first, with no gap and no repeat, and a tie on the time is broken by id", async () => {
    const same = ago(5 * MIN);
    const rows = [
      ...Array.from({ length: 33 }, (_, i) => conversation(10 + i)),
      conversation(60, { last_message_at: same }),
      conversation(61, { last_message_at: same }),
    ];
    load({ whatsapp_conversations: rows });

    const seen: string[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do {
      const reply = await read.listConversations(
        "t",
        { filter: "all", ...(cursor ? { cursor } : {}) },
        { clock },
      );
      if (!reply.ok) throw new Error("expected a page");
      expect(reply.conversations.length).toBeLessThanOrEqual(30);
      seen.push(...ids(reply));
      cursor = reply.nextCursor ?? undefined;
      pages += 1;
    } while (cursor && pages < 5);

    expect(pages).toBe(2);
    expect(seen).toHaveLength(35);
    expect(new Set(seen).size).toBe(35);
    const expected = [...rows]
      .sort(
        (a, b) =>
          Date.parse(String(b.last_message_at)) -
            Date.parse(String(a.last_message_at)) ||
          (String(b.id) < String(a.id) ? -1 : 1),
      )
      .map((r) => String(r.id));
    expect(seen).toEqual(expected);
  });

  test("the last page has no cursor", async () => {
    load({ whatsapp_conversations: [conversation(1), conversation(2)] });
    const reply = await read.listConversations(
      "t",
      { filter: "all" },
      { clock },
    );
    expect(reply.ok && reply.nextCursor).toBeNull();
  });

  test("a cursor that is not the one a page gave is refused and nothing is read", async () => {
    load({ whatsapp_conversations: [conversation(1)] });
    for (const cursor of [
      "garbage",
      Buffer.from(
        JSON.stringify({
          t: "2026-12-07T10:00:00Z),id.not.is.null,and(id.eq.x",
          id: uuid(1),
        }),
      ).toString("base64url"),
    ]) {
      expect(await read.listConversations("t", { cursor }, { clock })).toEqual({
        ok: false,
        error: "invalid",
      });
    }
    expect(log).toHaveLength(0);
  });

  test("an input with a key it does not know, or a filter it does not have, is refused", async () => {
    for (const input of [
      { filter: "everything" },
      { limit: 1000 },
      { q: 5 },
      "x",
    ]) {
      expect(await read.listConversations("t", input, { clock })).toEqual({
        ok: false,
        error: "invalid",
      });
    }
  });

  test("a database that fails is `failed` and says nothing of it", async () => {
    load({ whatsapp_conversations: [conversation(1)] }, { fail: () => true });
    const reply = await read.listConversations("t", {}, { clock });
    expect(reply).toEqual({ ok: false, error: "failed" });
  });

  test("a contact that cannot be read fails the page rather than naming people wrongly", async () => {
    load(
      { whatsapp_conversations: [conversation(1, { contact_id: uuid(7) })] },
      { fail: ({ table }) => table === "contacts" },
    );
    expect(await read.listConversations("t", {}, { clock })).toEqual({
      ok: false,
      error: "failed",
    });
  });
});

describe("the search", () => {
  function people() {
    load({
      whatsapp_conversations: [
        conversation(1, { contact_id: uuid(7), phone: "+34600112233" }),
        conversation(2, { profile_name: "María WA", phone: "+34611000222" }),
        conversation(3, { contact_id: uuid(8), phone: "+34622333444" }),
        conversation(4, { phone: "+34633555666" }),
      ],
      contacts: [
        { id: uuid(7), first_name: "Ana", last_name: "Pérez" },
        { id: uuid(8), first_name: "Ana", last_name: "Gómez" },
      ],
    });
  }
  const search = async (q: string) => {
    const reply = await read.listConversations(
      "t",
      { filter: "all", q },
      { clock },
    );
    if (!reply.ok) throw new Error(`search failed: ${reply.error}`);
    return ids(reply).sort();
  };

  test("by the contact's name, a word at a time", async () => {
    people();
    expect(await search("ana")).toEqual([uuid(101), uuid(103)]);
    expect(await search("ana perez")).toEqual([uuid(101)]);
    expect(await search("pérez ana")).toEqual([uuid(101)]);
    expect(await search("gómez")).toEqual([uuid(103)]);
  });

  test("by her WhatsApp name", async () => {
    people();
    expect(await search("maría")).toEqual([uuid(102)]);
  });

  test("by the number, however it is typed", async () => {
    people();
    expect(await search("600 11 22 33")).toEqual([uuid(101)]);
    expect(await search("+34 633")).toEqual([uuid(104)]);
    expect(await search("55 5666")).toEqual([uuid(104)]);
  });

  test("it is still the filter's: a closed conversation is not found under «all»", async () => {
    load({
      whatsapp_conversations: [
        conversation(1, { profile_name: "Ana WA" }),
        conversation(2, { profile_name: "Ana Dos", status: "closed" }),
      ],
    });
    expect(await search("ana")).toEqual([uuid(101)]);
  });

  test("a search with no match is an empty page, not an error", async () => {
    people();
    const reply = await read.listConversations(
      "t",
      { filter: "all", q: "zzzz" },
      { clock },
    );
    expect(reply).toEqual({ ok: true, conversations: [], nextCursor: null });
  });

  test("a query too short to mean anything is no search", async () => {
    people();
    expect(await search("a")).toHaveLength(4);
    expect(await search("   ")).toHaveLength(4);
  });

  test("wildcards are text: `%` and `_` match nobody and everybody is not returned", async () => {
    people();
    // Nothing left to search for: the list as it is.
    expect(await search("%%")).toHaveLength(4);
    expect(await search("a_a")).toHaveLength(4);
    // «999» is a number to look for, and `%` is just a mark.
    expect(await search("999%")).toEqual([]);
  });

  test("what a person types cannot become a filter: commas, parentheses and quotes are dropped, not obeyed", async () => {
    people();
    const hostile = [
      "ana),id.not.is.null,and(id.eq.x",
      "x,status.eq.closed",
      "\\) or 1=1 --",
      "'; drop table whatsapp_messages; --",
    ];
    for (const q of hostile) {
      const reply = await read.listConversations(
        "t",
        { filter: "all", q },
        { clock },
      );
      expect(reply.ok).toBe(true);
    }
    // No query carries any of that text in an `or(...)` or in a filter name.
    for (const query of log) {
      for (const step of query.chain) {
        if (step.name === "or") {
          expect(String(step.args[0])).not.toMatch(/not\.is|drop table|1=1/);
        }
      }
    }
  });

  test("a search is bounded: ids from three places, a few dozen at most, never the whole inbox", async () => {
    load({
      whatsapp_conversations: Array.from({ length: 80 }, (_, i) =>
        conversation(10 + i, { profile_name: "Ana WA" }),
      ),
    });
    const reply = await read.listConversations(
      "t",
      { filter: "all", q: "ana" },
      { clock },
    );
    expect(reply.ok && reply.conversations.length).toBeLessThanOrEqual(30);
  });
});

describe("a thread", () => {
  const C = uuid(101);

  function thread(extra: Row[] = []) {
    load({
      whatsapp_conversations: [conversation(1, { contact_id: uuid(7) })],
      contacts: [{ id: uuid(7), first_name: "Ana", last_name: "Pérez" }],
      whatsapp_messages: [
        message(1, C),
        message(2, C, {
          direction: "out",
          author: "team",
          status: "delivered",
          provider_id: "wamid.out",
          body: "Claro, a las 10.",
        }),
        message(3, C),
        ...extra,
      ],
    });
  }

  test("the conversation and its messages, oldest first", async () => {
    thread();
    const reply = await read.readThread("t", { conversationId: C }, { clock });
    if (!reply.ok) throw new Error("expected a thread");
    expect(reply.conversation).toMatchObject({
      id: C,
      displayName: "Ana Pérez",
    });
    expect(reply.messages.map((m) => m.id)).toEqual([
      uuid(501),
      uuid(502),
      uuid(503),
    ]);
    expect(reply.hasEarlier).toBe(false);
    expect(reply.messages[1]).toMatchObject({
      direction: "out",
      author: "team",
      text: "Claro, a las 10.",
      status: "delivered",
    });
  });

  test("a message is its text as plain text, with no path, no provider id and no author id", async () => {
    thread([
      message(4, C, {
        body: "<script>alert(1)</script> **hola**",
        author_user_id: uuid(9),
      }),
    ]);
    const reply = await read.readThread("t", { conversationId: C }, { clock });
    if (!reply.ok) throw new Error("expected a thread");
    expect(reply.messages[3]!.text).toBe("<script>alert(1)</script> **hola**");
    expect(JSON.stringify(reply)).not.toMatch(/wamid|author_user|provider_id/);
  });

  test("a file is its state, type, name and size, never where it is kept", async () => {
    thread([
      message(4, C, {
        kind: "document",
        body: null,
        media: {
          path: `${C}/${uuid(504)}.pdf`,
          mime: "application/pdf",
          size: 1234,
          sha256: "abc",
          filename: "analitica.pdf",
          metaMediaId: "777",
          state: "stored",
        },
      }),
    ]);
    const reply = await read.readThread("t", { conversationId: C }, { clock });
    if (!reply.ok) throw new Error("expected a thread");
    expect(reply.messages[3]!.media).toEqual({
      state: "stored",
      mime: "application/pdf",
      filename: "analitica.pdf",
      size: 1234,
    });
    expect(JSON.stringify(reply)).not.toContain(C + "/");
    expect(JSON.stringify(reply)).not.toContain("777");
  });

  test("a message left at «sending» past what a send takes reads as unconfirmed, and nothing is written", async () => {
    thread([
      message(4, C, {
        direction: "out",
        author: "team",
        status: "sending",
        provider_id: null,
        created_at: ago(STUCK_SENDING_MS + 1_000),
        sent_at: null,
      }),
      message(5, C, {
        direction: "out",
        author: "team",
        status: "sending",
        provider_id: null,
        created_at: ago(5_000),
        sent_at: null,
      }),
    ]);
    const reply = await read.readThread("t", { conversationId: C }, { clock });
    if (!reply.ok) throw new Error("expected a thread");
    expect(reply.messages[3]).toMatchObject({
      status: "failed",
      error: UNCONFIRMED_MARK,
    });
    expect(reply.messages[4]).toMatchObject({ status: "sending", error: null });
    expect(log.some((q) => q.chain.some((s) => s.name === "update"))).toBe(
      false,
    );
  });

  test("a long thread shows the latest messages, oldest of them first, and says there are earlier ones", async () => {
    load({
      whatsapp_conversations: [conversation(1)],
      whatsapp_messages: Array.from({ length: 230 }, (_, i) =>
        message(i + 1, C, {
          created_at: new Date(NOW.getTime() - (400 - i) * MIN).toISOString(),
          sent_at: null,
        }),
      ),
    });
    const reply = await read.readThread("t", { conversationId: C }, { clock });
    if (!reply.ok) throw new Error("expected a thread");
    expect(reply.messages).toHaveLength(200);
    expect(reply.hasEarlier).toBe(true);
    expect(reply.messages[0]!.id).toBe(uuid(500 + 31));
    expect(reply.messages[199]!.id).toBe(uuid(500 + 230));
  });

  test("with `after`, only what came since, oldest first, and the conversation again", async () => {
    thread();
    const reply = await read.readThread(
      "t",
      { conversationId: C, after: uuid(501) },
      { clock },
    );
    if (!reply.ok) throw new Error("expected a thread");
    expect(reply.messages.map((m) => m.id)).toEqual([uuid(502), uuid(503)]);
    expect(reply.conversation.id).toBe(C);
    expect(reply.hasEarlier).toBe(false);
  });

  test("an `after` that is not a message of this conversation reads the whole thread", async () => {
    thread();
    const reply = await read.readThread(
      "t",
      { conversationId: C, after: uuid(999) },
      { clock },
    );
    expect(reply.ok && reply.messages).toHaveLength(3);
  });

  test("a conversation that is not there, and an id that is not one", async () => {
    thread();
    expect(
      await read.readThread("t", { conversationId: uuid(777) }, { clock }),
    ).toEqual({ ok: false, error: "not_found" });
    for (const input of [
      { conversationId: "nope" },
      { conversationId: C, extra: 1 },
      {},
      null,
    ]) {
      expect(await read.readThread("t", input, { clock })).toEqual({
        ok: false,
        error: "invalid",
      });
    }
  });
});

describe("the numbers of the menu", () => {
  test("`unread` is the SUM of her unopened messages over open conversations, so a second message raises it", async () => {
    load({
      whatsapp_conversations: [
        conversation(1, { unread_count: 3 }),
        conversation(2, { unread_count: 1 }),
        conversation(3, { unread_count: 0 }),
        conversation(4, { unread_count: 5, status: "closed" }),
      ],
    });
    const reply = await read.readInboxCounts("t", { clock });
    expect(reply).toEqual({ ok: true, counts: { unread: 4, unanswered: 3 } });
  });

  test("`unanswered` counts open conversations with a wait, not messages", async () => {
    load({
      whatsapp_conversations: [
        conversation(1, { unread_count: 7 }),
        conversation(2, { unanswered_since: null }),
        conversation(3, { status: "closed" }),
      ],
    });
    const reply = await read.readInboxCounts("t", { clock });
    // Conversation 2 has nothing waiting but still has its one unread message.
    expect(reply).toEqual({ ok: true, counts: { unread: 8, unanswered: 1 } });
  });

  test("an empty inbox is zeros", async () => {
    expect(await read.readInboxCounts("t", { clock })).toEqual({
      ok: true,
      counts: { unread: 0, unanswered: 0 },
    });
  });

  test("a read that fails is `failed`", async () => {
    load({}, { fail: () => true });
    expect(await read.readInboxCounts("t", { clock })).toEqual({
      ok: false,
      error: "failed",
    });
  });
});

describe("the address of a file", () => {
  const C = uuid(101);
  const M = uuid(504);

  function withFile(media: Record<string, unknown> | null, over: Row = {}) {
    load({
      whatsapp_conversations: [conversation(1)],
      whatsapp_messages: [
        message(4, C, {
          kind: "image",
          body: null,
          media: media && {
            path: `${C}/${M}.jpg`,
            mime: "image/jpeg",
            size: 10,
            sha256: "abc",
            filename: null,
            metaMediaId: "777",
            state: "stored",
            ...media,
          },
          ...over,
        }),
      ],
    });
  }

  test("a stored file gets a signed address of 60 seconds on the private bucket, to be drawn in the page", async () => {
    const storage = fakeStorage();
    state.storage = storage.storage;
    withFile({});
    const reply = await read.signMediaUrl("t", M, { clock });
    expect(reply).toEqual({
      ok: true,
      url: `https://storage.test/object/sign/whatsapp-media/${C}/${M}.jpg?token=t`,
      expiresIn: 60,
      mime: "image/jpeg",
      filename: null,
      inline: true,
    });
    expect(storage.signed).toEqual([
      {
        bucket: "whatsapp-media",
        path: `${C}/${M}.jpg`,
        expiresIn: 60,
        options: undefined,
      },
    ]);
  });

  test("a type a browser should not draw is signed with a download header, under its own name", async () => {
    const storage = fakeStorage();
    state.storage = storage.storage;
    withFile({
      mime: "application/octet-stream",
      path: `${C}/${M}.bin`,
      filename: "extraño.html",
    });
    const reply = await read.signMediaUrl("t", M, { clock });
    expect(reply.ok && reply.inline).toBe(false);
    expect(storage.signed[0]!.options).toEqual({ download: "extraño.html" });
  });

  test("a file not stored yet says where its copy stands and gets no address", async () => {
    const storage = fakeStorage();
    state.storage = storage.storage;
    for (const copy of ["pending", "failed", "too_large"]) {
      withFile({ state: copy, path: null });
      expect(await read.signMediaUrl("t", M, { clock })).toEqual({
        ok: false,
        error: "not_stored",
        state: copy as "pending",
      });
    }
    expect(storage.signed).toEqual([]);
  });

  test("a path outside the message's own conversation folder is never signed", async () => {
    const storage = fakeStorage();
    state.storage = storage.storage;
    for (const path of [
      `${uuid(999)}/${M}.jpg`,
      `${C}/../${uuid(999)}/x.jpg`,
      "consents/signature.png",
      "",
      null,
    ]) {
      withFile({ path });
      expect((await read.signMediaUrl("t", M, { clock })).ok).toBe(false);
    }
    expect(storage.signed).toEqual([]);
  });

  test("a message with no file, one that is not there and an id that is not one", async () => {
    withFile(null, { kind: "text" });
    expect(await read.signMediaUrl("t", M, { clock })).toEqual({
      ok: false,
      error: "not_found",
    });
    expect(await read.signMediaUrl("t", uuid(777), { clock })).toEqual({
      ok: false,
      error: "not_found",
    });
    expect(await read.signMediaUrl("t", "nope", { clock })).toEqual({
      ok: false,
      error: "invalid",
    });
  });

  test("a storage that refuses is `failed`", async () => {
    state.storage = fakeStorage({ signError: "object not found" }).storage;
    withFile({});
    expect(await read.signMediaUrl("t", M, { clock })).toEqual({
      ok: false,
      error: "failed",
    });
  });
});

describe("the key of a cursor round trip", () => {
  test("the cursor a page hands back is the last row's pair, as the database printed it", async () => {
    load({
      whatsapp_conversations: Array.from({ length: 31 }, (_, i) =>
        conversation(i + 1),
      ),
    });
    const reply = await read.listConversations(
      "t",
      { filter: "all" },
      { clock },
    );
    if (!reply.ok) throw new Error("expected a page");
    const last = reply.conversations[29]!;
    expect(reply.nextCursor).toBe(
      encodeCursor({ t: last.lastMessageAt, id: last.id }),
    );
  });
});
