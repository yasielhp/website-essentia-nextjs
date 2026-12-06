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
import { fakeInboxDb, uuid, type Row } from "./fake-inbox-db";

/**
 * What the team does to a conversation besides answering it, run for real
 * through its door with the session check, the database and (for the copy of a
 * file) Meta's server replaced. What matters: only an administrator, a read
 * mark that cannot hide a message she has not seen, a close that ends the wait
 * (so the office is never emailed about a conversation that was dealt with),
 * and a file copy that is asked of Meta only for a message that has one.
 */

const harness = adminHarness();
const { state } = harness;
let core: typeof import("./state");
let quiet: ReturnType<typeof spyOn> | undefined;

const NOW = new Date("2026-12-07T10:00:00.000Z");
const clock = () => NOW;
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const MIN = 60_000;
const C = uuid(101);

let tables: { whatsapp_conversations: Row[]; whatsapp_messages: Row[] };
let log: ReturnType<typeof fakeInboxDb>["log"];

function conversation(over: Row = {}): Row {
  return {
    id: C,
    phone: "+34600112233",
    contact_id: null,
    profile_name: null,
    status: "open",
    handler: "team",
    last_inbound_at: ago(10 * MIN),
    last_message_at: ago(10 * MIN),
    last_message_preview: "Hola",
    last_message_direction: "in",
    unread_count: 3,
    unanswered_since: ago(30 * MIN),
    alerted_at: ago(5 * MIN),
    created_at: ago(60 * MIN),
    updated_at: ago(10 * MIN),
    ...over,
  };
}

function load(rows: Row[] = [conversation()], messages: Row[] = []) {
  tables = { whatsapp_conversations: rows, whatsapp_messages: messages };
  const made = fakeInboxDb(tables, { now: clock });
  log = made.log;
  state.database = made.db;
}

beforeAll(async () => {
  await harness.install();
  core = await import("./state");
});

afterAll(() => harness.restore());

beforeEach(() => {
  harness.reset();
  quiet?.mockRestore();
  quiet = spyOn(console, "error").mockImplementation(() => {});
  state.storage = fakeStorage().storage;
  load();
});

describe("who may", () => {
  test("only an administrator, and before the input is looked at", async () => {
    for (const role of ["staff", "partner", "client", null]) {
      harness.reset();
      state.role = role;
      expect(await core.markInboxRead("t", { garbage: 1 })).toEqual({
        ok: false,
        error: "forbidden",
      });
      expect(await core.setInboxConversationStatus("t", null)).toEqual({
        ok: false,
        error: "forbidden",
      });
      expect(await core.retryInboxMedia("t", 5)).toEqual({
        ok: false,
        error: "forbidden",
      });
    }
    expect(log).toHaveLength(0);
    expect(state.clientMade).toBe(false);
  });
});

describe("marking a conversation read", () => {
  test("its unread count goes to zero and nothing else changes", async () => {
    const result = await core.markInboxRead(
      "t",
      { conversationId: C },
      { clock },
    );
    expect(result).toEqual({ ok: true, marked: true });
    expect(tables.whatsapp_conversations[0]).toMatchObject({
      unread_count: 0,
      updated_at: NOW.toISOString(),
      // Reading is not answering.
      unanswered_since: ago(30 * MIN),
      alerted_at: ago(5 * MIN),
      status: "open",
    });
  });

  test("a message of hers newer than what the screen showed is NOT marked read: the next poll will", async () => {
    const result = await core.markInboxRead(
      "t",
      { conversationId: C, seenAt: ago(20 * MIN) },
      { clock },
    );
    expect(result).toEqual({ ok: true, marked: false });
    expect(tables.whatsapp_conversations[0]!.unread_count).toBe(3);
  });

  test("with her last message in view it is marked", async () => {
    const result = await core.markInboxRead(
      "t",
      { conversationId: C, seenAt: ago(10 * MIN) },
      { clock },
    );
    expect(result).toEqual({ ok: true, marked: true });
    expect(tables.whatsapp_conversations[0]!.unread_count).toBe(0);
  });

  test("a conversation that is not there is `not_found`, with or without the mark", async () => {
    for (const input of [
      { conversationId: uuid(777) },
      { conversationId: uuid(777), seenAt: ago(MIN) },
    ]) {
      expect(await core.markInboxRead("t", input, { clock })).toEqual({
        ok: false,
        error: "not_found",
      });
    }
  });

  test("an input with another key, a bad id or a bad instant is refused", async () => {
    for (const input of [
      { conversationId: C, unread_count: 99 },
      { conversationId: "nope" },
      { conversationId: C, seenAt: "yesterday" },
      { conversationId: C, seenAt: "2026-12-07T10:00:00Z),id.not.is.null" },
      null,
    ]) {
      expect(await core.markInboxRead("t", input, { clock })).toEqual({
        ok: false,
        error: "invalid",
      });
    }
    expect(tables.whatsapp_conversations[0]!.unread_count).toBe(3);
  });
});

describe("closing and reopening", () => {
  test("closing ends the wait and its alert, and reads what was unread", async () => {
    const result = await core.setInboxConversationStatus(
      "t",
      { conversationId: C, status: "closed" },
      { clock },
    );
    expect(result).toEqual({ ok: true, status: "closed" });
    expect(tables.whatsapp_conversations[0]).toMatchObject({
      status: "closed",
      unanswered_since: null,
      alerted_at: null,
      unread_count: 0,
      updated_at: NOW.toISOString(),
    });
  });

  test("reopening only opens it: the wait does not come back by itself", async () => {
    load([
      conversation({
        status: "closed",
        unanswered_since: null,
        alerted_at: null,
        unread_count: 0,
      }),
    ]);
    const result = await core.setInboxConversationStatus(
      "t",
      { conversationId: C, status: "open" },
      { clock },
    );
    expect(result).toEqual({ ok: true, status: "open" });
    expect(tables.whatsapp_conversations[0]).toMatchObject({
      status: "open",
      unanswered_since: null,
      unread_count: 0,
    });
  });

  test("a conversation that is not there, a status that does not exist, an extra key", async () => {
    expect(
      await core.setInboxConversationStatus(
        "t",
        { conversationId: uuid(777), status: "closed" },
        { clock },
      ),
    ).toEqual({ ok: false, error: "not_found" });
    for (const input of [
      { conversationId: C, status: "archived" },
      { conversationId: C },
      { conversationId: C, status: "closed", handler: "agent" },
    ]) {
      expect(
        await core.setInboxConversationStatus("t", input, { clock }),
      ).toEqual({ ok: false, error: "invalid" });
    }
    expect(tables.whatsapp_conversations[0]!.status).toBe("open");
  });
});

describe("copying a file again by hand", () => {
  test("a message that is not there is `not_found`; one with no file, or one already final, is skipped and Meta is not asked", async () => {
    const asked: string[] = [];
    const spy = spyOn(globalThis, "fetch").mockImplementation((async (
      input: RequestInfo | URL,
    ) => {
      asked.push(String(input));
      throw new Error("no network in a test");
    }) as unknown as typeof fetch);
    const previous = process.env.WHATSAPP_ACCESS_TOKEN;
    process.env.WHATSAPP_ACCESS_TOKEN = "test-token";
    try {
      load(
        [conversation()],
        [
          {
            id: uuid(500),
            conversation_id: C,
            kind: "text",
            media: null,
            status: "received",
          },
          {
            id: uuid(501),
            conversation_id: C,
            kind: "image",
            media: {
              path: `${C}/${uuid(501)}.jpg`,
              mime: "image/jpeg",
              size: 1,
              sha256: null,
              filename: null,
              metaMediaId: "55",
              state: "stored",
            },
            status: "received",
          },
        ],
      );
      expect(
        await core.retryInboxMedia("t", { messageId: uuid(999) }, { clock }),
      ).toEqual({ ok: false, error: "not_found" });
      expect(
        await core.retryInboxMedia("t", { messageId: uuid(500) }, { clock }),
      ).toEqual({ ok: true, state: "skipped" });
      expect(
        await core.retryInboxMedia("t", { messageId: uuid(501) }, { clock }),
      ).toEqual({ ok: true, state: "skipped" });
      expect(asked).toEqual([]);
    } finally {
      spy.mockRestore();
      if (previous === undefined) delete process.env.WHATSAPP_ACCESS_TOKEN;
      else process.env.WHATSAPP_ACCESS_TOKEN = previous;
    }
  });

  test("a file that failed is tried again because an administrator asked, and one that is pending is tried", async () => {
    const BYTES = new TextEncoder().encode("a photo");
    const INFO = "https://graph.facebook.com/v21.0/55";
    const FILE =
      "https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=55";
    const asked: string[] = [];
    const spy = spyOn(globalThis, "fetch").mockImplementation((async (
      input: RequestInfo | URL,
    ) => {
      const url = String(input);
      asked.push(url);
      if (url === INFO) {
        return new Response(
          JSON.stringify({ url: FILE, mime_type: "image/jpeg" }),
          { status: 200 },
        );
      }
      if (url === FILE) {
        return new Response(new Uint8Array(BYTES), {
          status: 200,
          headers: { "content-type": "image/jpeg" },
        });
      }
      throw new Error(`unexpected request to ${url}`);
    }) as unknown as typeof fetch);
    const previous = process.env.WHATSAPP_ACCESS_TOKEN;
    process.env.WHATSAPP_ACCESS_TOKEN = "test-token";
    const uploads: string[] = [];
    state.storage = {
      from: (bucket: string) => ({
        upload: async (path: string) => {
          uploads.push(`${bucket}/${path}`);
          return { data: { path }, error: null };
        },
      }),
    };
    try {
      for (const copy of ["failed", "pending"]) {
        asked.length = 0;
        uploads.length = 0;
        load(
          [conversation()],
          [
            {
              id: uuid(501),
              conversation_id: C,
              kind: "image",
              media: {
                path: null,
                mime: "image/jpeg",
                size: null,
                sha256: null,
                filename: null,
                metaMediaId: "55",
                state: copy,
              },
              status: "received",
            },
          ],
        );
        expect(
          await core.retryInboxMedia("t", { messageId: uuid(501) }, { clock }),
        ).toEqual({ ok: true, state: "stored" });
        expect(asked).toEqual([INFO, FILE]);
        expect(uploads).toEqual([`whatsapp-media/${C}/${uuid(501)}.jpg`]);
        expect((tables.whatsapp_messages[0]!.media as Row).state).toBe(
          "stored",
        );
      }
    } finally {
      spy.mockRestore();
      if (previous === undefined) delete process.env.WHATSAPP_ACCESS_TOKEN;
      else process.env.WHATSAPP_ACCESS_TOKEN = previous;
    }
  });

  test("an input that is not a message id is refused", async () => {
    for (const input of [
      { messageId: "nope" },
      { messageId: uuid(1), x: 1 },
      {},
    ]) {
      expect(await core.retryInboxMedia("t", input, { clock })).toEqual({
        ok: false,
        error: "invalid",
      });
    }
  });
});
