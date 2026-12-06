import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";
import type { TextSend, TextSendResult } from "@/lib/whatsapp/client";
import { adminHarness, ADMIN_ID } from "./admin-harness";
import { UNCONFIRMED_MARK } from "./delivery";
import { fakeInboxDb, uuid, type Row } from "./fake-inbox-db";

/**
 * A reply from the dashboard, run for real through its door with the session
 * check and the database replaced and Meta's client a fake that records what it
 * is asked. What matters: the message is written BEFORE it goes out; a window
 * that is closed never reaches Meta; a failure that does not prove Meta did not
 * take the message is marked unconfirmed and is NEVER sent again by itself; and
 * the conversation moves only for a message Meta accepted.
 */

const harness = adminHarness();
const { state } = harness;
let core: typeof import("./send");
let quiet: ReturnType<typeof spyOn> | undefined;
let warned: ReturnType<typeof spyOn> | undefined;

const NOW = new Date("2026-12-07T10:00:00.000Z");
const clock = () => NOW;
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const HOUR = 3_600_000;
const MIN = 60_000;
const C = uuid(101);
const PHONE = "+34600112233";

let tables: { whatsapp_conversations: Row[]; whatsapp_messages: Row[] };
let log: ReturnType<typeof fakeInboxDb>["log"];

function conversation(over: Row = {}): Row {
  return {
    id: C,
    phone: PHONE,
    contact_id: null,
    profile_name: "Ana",
    status: "open",
    handler: "team",
    last_inbound_at: ago(2 * HOUR),
    last_message_at: ago(2 * HOUR),
    last_message_preview: "¿Tenéis hueco?",
    last_message_direction: "in",
    unread_count: 2,
    unanswered_since: ago(2 * HOUR),
    alerted_at: ago(HOUR),
    created_at: ago(3 * HOUR),
    updated_at: ago(2 * HOUR),
    ...over,
  };
}

function load(
  conversations: Row[] = [conversation()],
  options: Parameters<typeof fakeInboxDb>[1] = {},
) {
  tables = { whatsapp_conversations: conversations, whatsapp_messages: [] };
  const made = fakeInboxDb(tables, { now: clock, ...options });
  log = made.log;
  state.database = made.db;
}

/** Meta's client, as a fake that records what it is asked and what the database held then. */
function meta(
  answer: TextSendResult | (() => Promise<TextSendResult>) = {
    status: "sent",
    providerId: "wamid.OUT1",
  },
) {
  const sent: { send: TextSend; rowsThen: Row[] }[] = [];
  return {
    sent,
    deps: {
      isConfigured: () => true,
      clock,
      sendText: async (send: TextSend) => {
        sent.push({
          send,
          rowsThen: tables.whatsapp_messages.map((row) => ({ ...row })),
        });
        return typeof answer === "function" ? answer() : answer;
      },
    },
  };
}

const reply = (
  text: string,
  deps: Parameters<typeof core.sendInboxReplyCore>[2],
  conversationId = C,
) => core.sendInboxReplyCore("token", { conversationId, body: text }, deps);

beforeAll(async () => {
  await harness.install();
  core = await import("./send");
});

afterAll(() => harness.restore());

beforeEach(() => {
  harness.reset();
  quiet?.mockRestore();
  warned?.mockRestore();
  quiet = spyOn(console, "error").mockImplementation(() => {});
  warned = spyOn(console, "warn").mockImplementation(() => {});
  load();
});

describe("a reply that goes out", () => {
  test("it is written as «sending» BEFORE Meta is asked, then closed as «sent» with Meta's id", async () => {
    const m = meta();
    const result = await reply("Hola Ana, claro que sí.", m.deps);

    expect(m.sent).toHaveLength(1);
    expect(m.sent[0]!.send).toEqual({
      to: PHONE,
      body: "Hola Ana, claro que sí.",
    });
    // When Meta was asked, the row was already there and still `sending`.
    expect(m.sent[0]!.rowsThen).toHaveLength(1);
    expect(m.sent[0]!.rowsThen[0]).toMatchObject({
      direction: "out",
      author: "team",
      author_user_id: ADMIN_ID,
      kind: "text",
      body: "Hola Ana, claro que sí.",
      status: "sending",
      conversation_id: C,
    });

    expect(tables.whatsapp_messages).toHaveLength(1);
    expect(tables.whatsapp_messages[0]).toMatchObject({
      status: "sent",
      provider_id: "wamid.OUT1",
      sent_at: NOW.toISOString(),
      error: null,
    });
    expect(result.ok && result.message).toMatchObject({
      direction: "out",
      author: "team",
      kind: "text",
      text: "Hola Ana, claro que sí.",
      status: "sent",
      error: null,
      at: NOW.toISOString(),
    });
  });

  test("the conversation is answered: the wait and its alert end, and the list line is the reply", async () => {
    await reply("Hola Ana, claro que sí.", meta().deps);
    // Nothing odd to say about a normal reply.
    expect(warned?.mock.calls).toHaveLength(0);
    expect(tables.whatsapp_conversations[0]).toMatchObject({
      unanswered_since: null,
      alerted_at: null,
      last_message_at: NOW.toISOString(),
      last_message_preview: "Hola Ana, claro que sí.",
      last_message_direction: "out",
      updated_at: NOW.toISOString(),
      status: "open",
      // Answering does not read her messages for her.
      unread_count: 2,
      // And the window is still hers: it counts from HER last message.
      last_inbound_at: ago(2 * HOUR),
    });
  });

  test("a closed conversation is open again once the team writes to it", async () => {
    load([conversation({ status: "closed", unanswered_since: null })]);
    await reply("Una cosa más.", meta().deps);
    expect(tables.whatsapp_conversations[0]!.status).toBe("open");
  });

  test("a message of hers that arrived while the reply was going out still waits for an answer", async () => {
    const m = meta(async () => {
      // Meanwhile she wrote again.
      Object.assign(tables.whatsapp_conversations[0]!, {
        last_inbound_at: ago(5_000),
        last_message_at: ago(5_000),
        last_message_preview: "¿Hola?",
        last_message_direction: "in",
        unanswered_since: ago(2 * HOUR),
      });
      return { status: "sent", providerId: "wamid.OUT1" };
    });
    const result = await reply("Hola Ana.", m.deps);
    expect(result.ok).toBe(true);
    // Said in the log: a reply that moved nothing is a thing to look at if it
    // is ever every reply.
    expect(JSON.stringify(warned?.mock.calls)).toContain("was not moved");
    expect(JSON.stringify(warned?.mock.calls)).not.toContain("Hola Ana");
    expect(tables.whatsapp_conversations[0]).toMatchObject({
      unanswered_since: ago(2 * HOUR),
      last_message_preview: "¿Hola?",
      last_message_direction: "in",
    });
    // The message itself is recorded all the same.
    expect(tables.whatsapp_messages[0]!.status).toBe("sent");
  });

  test("a text is scrubbed like everything stored: NUL and direction overrides go, lines stay", async () => {
    const m = meta();
    await reply(
      `Línea uno${String.fromCharCode(0)}\n\nLínea ${String.fromCharCode(0x202e)}dos`,
      m.deps,
    );
    expect(m.sent[0]!.send.body).toBe("Línea uno\n\nLínea dos");
  });

  test("what she receives is what is stored, word for word, markup and all: text is data", async () => {
    const m = meta();
    await reply("<b>hola</b> & más", m.deps);
    expect(m.sent[0]!.send.body).toBe("<b>hola</b> & más");
    expect(tables.whatsapp_messages[0]!.body).toBe("<b>hola</b> & más");
  });

  test("a send Meta accepted with no id is still sent, with no provider id to follow", async () => {
    await reply("Hola.", meta({ status: "sent", providerId: null }).deps);
    expect(tables.whatsapp_messages[0]).toMatchObject({
      status: "sent",
      provider_id: null,
    });
  });
});

describe("the 24-hour window", () => {
  test("a closed window is `window_closed` and Meta is not asked, nor anything written", async () => {
    load([conversation({ last_inbound_at: ago(25 * HOUR) })]);
    const m = meta();
    expect(await reply("Hola.", m.deps)).toEqual({
      ok: false,
      error: "window_closed",
    });
    expect(m.sent).toHaveLength(0);
    expect(tables.whatsapp_messages).toHaveLength(0);
  });

  test("at exactly 24 hours it is closed, a minute before it is open (the call's own clock decides)", async () => {
    load([conversation({ last_inbound_at: ago(24 * HOUR) })]);
    expect((await reply("Hola.", meta().deps)).ok).toBe(false);
    load([conversation({ last_inbound_at: ago(24 * HOUR - MIN) })]);
    expect((await reply("Hola.", meta().deps)).ok).toBe(true);
  });

  test("a client who never wrote has no window", async () => {
    load([conversation({ last_inbound_at: null })]);
    const m = meta();
    expect(await reply("Hola.", m.deps)).toEqual({
      ok: false,
      error: "window_closed",
    });
    expect(m.sent).toHaveLength(0);
  });

  test("a conversation with a BAJA on its contact is still answered inside the window: she wrote, and answering her is attention", async () => {
    // The inbox reads no consent at all to answer: the window is the rule.
    const m = meta();
    expect((await reply("Hola.", m.deps)).ok).toBe(true);
    expect(log.some((q) => q.table === "contacts")).toBe(false);
  });
});

describe("what is refused before anything is written", () => {
  test("nothing is configured: `not_configured`, no write, no call", async () => {
    const m = meta();
    const result = await reply("Hola.", {
      ...m.deps,
      isConfigured: () => false,
    });
    expect(result).toEqual({ ok: false, error: "not_configured" });
    expect(m.sent).toHaveLength(0);
    expect(tables.whatsapp_messages).toHaveLength(0);
    expect(log).toHaveLength(0);
  });

  test("an empty text, one of only blanks, one over the limit (never cut), and keys it does not know", async () => {
    const m = meta();
    const huge = "x".repeat(4097);
    for (const input of [
      { conversationId: C, body: "" },
      { conversationId: C, body: "  \n  " },
      { conversationId: C, body: huge },
      { conversationId: C, body: "x".repeat(20_000) },
      { conversationId: C, body: "Hola", status: "sent" },
      { conversationId: C, body: "Hola", authorUserId: uuid(9) },
      { conversationId: C },
      { body: "Hola" },
      { conversationId: "nope", body: "Hola" },
      { conversationId: C, body: 5 },
      null,
      "Hola",
    ]) {
      expect(await core.sendInboxReplyCore("token", input, m.deps)).toEqual({
        ok: false,
        error: "invalid",
      });
    }
    expect(m.sent).toHaveLength(0);
    expect(tables.whatsapp_messages).toHaveLength(0);
  });

  test("4096 characters exactly go through whole", async () => {
    const m = meta();
    const exact = "y".repeat(4096);
    expect((await reply(exact, m.deps)).ok).toBe(true);
    expect(m.sent[0]!.send.body).toBe(exact);
  });

  test("a conversation that is not there is `not_found`, with nothing written", async () => {
    const m = meta();
    expect(await reply("Hola.", m.deps, uuid(777))).toEqual({
      ok: false,
      error: "not_found",
    });
    expect(m.sent).toHaveLength(0);
    expect(tables.whatsapp_messages).toHaveLength(0);
  });

  test("only an administrator, and before the input is even read", async () => {
    const m = meta();
    for (const role of ["staff", "partner", "client", null]) {
      harness.reset();
      state.role = role;
      expect(
        await core.sendInboxReplyCore("token", { garbage: true }, m.deps),
      ).toEqual({ ok: false, error: "forbidden" });
    }
    expect(m.sent).toHaveLength(0);
    expect(log).toHaveLength(0);
    expect(state.clientMade).toBe(false);
  });
});

describe("when Meta refuses or does not answer", () => {
  test("error 131047 is `window_closed`: the row says so, the conversation does not move", async () => {
    const m = meta({
      status: "window_closed",
      error: "Re-engagement message",
      code: 131047,
    });
    const result = await reply("Hola.", m.deps);
    expect(result).toMatchObject({ ok: false, error: "window_closed" });
    expect(tables.whatsapp_messages[0]).toMatchObject({
      status: "failed",
      error: "131047: Re-engagement message",
    });
    expect(tables.whatsapp_conversations[0]).toMatchObject({
      unanswered_since: ago(2 * HOUR),
      last_message_preview: "¿Tenéis hueco?",
    });
    expect(!result.ok && result.message).toMatchObject({
      status: "failed",
      error: "131047: Re-engagement message",
    });
  });

  test("a refusal is `failed`, with Meta's code and reason, and the conversation does not move", async () => {
    const m = meta({ status: "failed", error: "Invalid parameter", code: 100 });
    const result = await reply("Hola.", m.deps);
    expect(result).toMatchObject({ ok: false, error: "failed" });
    expect(tables.whatsapp_messages[0]).toMatchObject({
      status: "failed",
      error: "100: Invalid parameter",
    });
    expect(tables.whatsapp_conversations[0]!.unanswered_since).not.toBeNull();
  });

  test("a failure that does not prove Meta did not take it is `unconfirmed`, marked as such, and NEVER sent again by itself", async () => {
    const m = meta({
      status: "failed",
      error: "The operation timed out",
      ambiguous: true,
    });
    const result = await reply("Hola.", m.deps);
    expect(result).toMatchObject({ ok: false, error: "unconfirmed" });
    expect(m.sent).toHaveLength(1);
    const row = tables.whatsapp_messages[0]!;
    expect(row.status).toBe("failed");
    expect(String(row.error).startsWith(UNCONFIRMED_MARK)).toBe(true);
    expect(String(row.error)).toContain("timed out");
    // The conversation is NOT marked answered: nobody knows she has it.
    expect(tables.whatsapp_conversations[0]!.unanswered_since).not.toBeNull();
    // And nothing in the code sends it again: still one call, one row.
    expect(tables.whatsapp_messages).toHaveLength(1);
  });

  test("the team retrying by hand is a new message, a new row and a new call", async () => {
    const m = meta({ status: "failed", error: "boom", ambiguous: true });
    await reply("Hola.", m.deps);
    const again = meta();
    await reply("Hola.", again.deps);
    expect(tables.whatsapp_messages).toHaveLength(2);
    expect(tables.whatsapp_messages.map((r) => r.status)).toEqual([
      "failed",
      "sent",
    ]);
  });

  test("a client that says nothing is configured after all is `not_configured`, with its row failed and not left sending", async () => {
    const m = meta({ status: "skipped" });
    const result = await reply("Hola.", m.deps);
    expect(result).toMatchObject({ ok: false, error: "not_configured" });
    expect(tables.whatsapp_messages[0]!.status).toBe("failed");
  });

  test("Meta's words are kept on one line and cut short", async () => {
    const m = meta({
      status: "failed",
      error: `${"x".repeat(500)}\nsecond line`,
      code: 131000,
    });
    await reply("Hola.", m.deps);
    const error = String(tables.whatsapp_messages[0]!.error);
    expect(error.startsWith("131000: xxx")).toBe(true);
    expect(error).not.toContain("\n");
    expect(Array.from(error).length).toBeLessThanOrEqual(300);
  });
});

describe("when the database or the clock fails", () => {
  test("a row that cannot be written means nothing was sent", async () => {
    load([conversation()], {
      fail: ({ table, kind }) =>
        table === "whatsapp_messages" && kind === "insert",
    });
    const m = meta();
    expect(await reply("Hola.", m.deps)).toEqual({
      ok: false,
      error: "failed",
    });
    expect(m.sent).toHaveLength(0);
  });

  test("a message Meta ACCEPTED whose row cannot be closed is still `ok`, and the row is read as unconfirmed, never as a lie", async () => {
    load([conversation()], {
      fail: ({ table, kind }) =>
        table === "whatsapp_messages" && kind === "update",
    });
    const m = meta();
    const result = await reply("Hola.", m.deps);
    expect(result.ok).toBe(true);
    expect(tables.whatsapp_messages[0]!.status).toBe("sending");
    expect(JSON.stringify(quiet?.mock.calls)).toContain("WAS sent");
  });

  test("a conversation that cannot be moved after a good send is logged and the send is still `ok`", async () => {
    load([conversation()], {
      fail: ({ table, kind }) =>
        table === "whatsapp_conversations" && kind === "update",
    });
    const result = await reply("Hola.", meta().deps);
    expect(result.ok).toBe(true);
    expect(tables.whatsapp_messages[0]!.status).toBe("sent");
    expect(JSON.stringify(quiet?.mock.calls)).toContain("could not be moved");
  });

  test("a call that runs out of time before anything is written is a `timeout`", async () => {
    load([conversation()], {
      fail: () => false,
    });
    const slow = {
      from: () => ({
        select: () => ({
          eq: () => ({ maybeSingle: () => new Promise(() => {}) }),
        }),
      }),
    };
    state.database = slow;
    const m = meta();
    const result = await reply("Hola.", { ...m.deps, deadlineMs: 30 });
    expect(result).toEqual({ ok: false, error: "timeout" });
    expect(m.sent).toHaveLength(0);
  });

  test("a call that runs out of time after the row was written is `unconfirmed`: it may have gone out", async () => {
    const m = meta(() => new Promise(() => {}));
    const result = await reply("Hola.", { ...m.deps, deadlineMs: 40 });
    expect(result).toEqual({ ok: false, error: "unconfirmed" });
    expect(m.sent).toHaveLength(1);
    // The row is left at «sending»: the thread reads it as unconfirmed.
    expect(tables.whatsapp_messages[0]!.status).toBe("sending");
  });
});

describe("the text of a reply", () => {
  test("outgoingText scrubs, trims and refuses an empty or an over-long text", () => {
    expect(core.outgoingText("  hola \n")).toBe("hola");
    expect(core.outgoingText("\n\n")).toBeNull();
    expect(core.outgoingText("x".repeat(4097))).toBeNull();
    expect(core.outgoingText("x".repeat(4096))).toHaveLength(4096);
    // Counted in characters, as the database counts: 4096 emoji are fine.
    expect(Array.from(core.outgoingText("😀".repeat(4096))!)).toHaveLength(
      4096,
    );
    expect(core.outgoingText("😀".repeat(4097))).toBeNull();
  });
});
