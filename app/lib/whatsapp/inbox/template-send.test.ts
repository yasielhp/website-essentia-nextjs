import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";
import type { TemplateSend } from "@/lib/whatsapp/client";
import type { WhatsAppSendResult } from "@/lib/whatsapp/types";
import { adminHarness, ADMIN_ID } from "./admin-harness";
import { UNCONFIRMED_MARK } from "./delivery";
import { fakeInboxDb, uuid, type Row } from "./fake-inbox-db";

/**
 * A template sent from the dashboard to a conversation whose window is closed,
 * run for real through its door with the session check and the database
 * replaced and Meta's client a fake that records what it is asked.
 *
 * What matters, and is held here: the number that said STOP is never written
 * to (inside the window or out, however the stop is recorded, and a STOP list
 * nobody could read counts as a stop); the template is judged on the SERVER by
 * the same rules the picker used; the row is written BEFORE Meta is asked and
 * is NEVER sent again by itself; the conversation moves only for a message Meta
 * accepted.
 */

const harness = adminHarness();
const { state } = harness;
let core: typeof import("./template-send");
let quiet: ReturnType<typeof spyOn> | undefined;
let warned: ReturnType<typeof spyOn> | undefined;

const NOW = new Date("2026-12-07T10:00:00.000Z");
const clock = () => NOW;
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const HOUR = 3_600_000;
const MIN = 60_000;
const C = uuid(101);
const CONTACT = uuid(301);
const T = uuid(401);
const PHONE = "+34600112233";

type Tables = {
  whatsapp_conversations: Row[];
  whatsapp_messages: Row[];
  contacts: Row[];
  whatsapp_templates: Row[];
  whatsapp_suppressed_phones: Row[];
};
let tables: Tables;
let log: ReturnType<typeof fakeInboxDb>["log"];

/** A conversation whose window closed two days ago. */
function conversation(over: Row = {}): Row {
  return {
    id: C,
    phone: PHONE,
    contact_id: null,
    profile_name: "Ana",
    status: "open",
    handler: "team",
    last_inbound_at: ago(48 * HOUR),
    last_message_at: ago(48 * HOUR),
    last_message_preview: "¿Tenéis hueco?",
    last_message_direction: "in",
    unread_count: 1,
    unanswered_since: ago(48 * HOUR),
    alerted_at: ago(47 * HOUR),
    created_at: ago(50 * HOUR),
    updated_at: ago(48 * HOUR),
    ...over,
  };
}

function template(over: Row = {}): Row {
  return {
    id: T,
    meta_id: "meta-1",
    name: "seguimos_por_aqui",
    language: "es",
    category: "UTILITY",
    status: "APPROVED",
    header_format: null,
    header_text: null,
    body: "Hola {{1}}, hemos leído tu mensaje. {{2}}",
    footer_text: null,
    buttons: [],
    param_count: 2,
    example_params: ["Ana", "Un saludo"],
    rejection_reason: null,
    unsupported_reason: null,
    synced_at: ago(HOUR),
    created_by: null,
    created_at: ago(24 * HOUR),
    updated_at: ago(HOUR),
    ...over,
  };
}

function contact(over: Row = {}): Row {
  return {
    id: CONTACT,
    first_name: "Ana",
    last_name: "Pérez",
    email: "ana@example.test",
    phone: "600 11 22 33",
    preferred_language: "es",
    whatsapp_opted_in_at: ago(100 * HOUR),
    whatsapp_marketing_opted_in_at: null,
    whatsapp_opted_out_at: null,
    newsletter_subscribed: false,
    newsletter_unsubscribed_at: null,
    ...over,
  };
}

function load(
  data: Partial<Tables> = {},
  options: Parameters<typeof fakeInboxDb>[1] = {},
) {
  tables = {
    whatsapp_conversations: [conversation()],
    whatsapp_messages: [],
    contacts: [],
    whatsapp_templates: [template()],
    whatsapp_suppressed_phones: [],
    ...data,
  };
  const made = fakeInboxDb(tables, { now: clock, ...options });
  log = made.log;
  state.database = made.db;
}

/** Meta's client, as a fake that records what it is asked and what the database held then. */
function meta(
  answer: WhatsAppSendResult | (() => Promise<WhatsAppSendResult>) = {
    status: "sent",
    providerId: "wamid.OUT1",
  },
) {
  const sent: { send: TemplateSend; rowsThen: Row[] }[] = [];
  return {
    sent,
    deps: {
      isConfigured: () => true,
      clock,
      sendTemplate: async (send: TemplateSend) => {
        sent.push({
          send,
          rowsThen: tables.whatsapp_messages.map((row) => ({ ...row })),
        });
        return typeof answer === "function" ? answer() : answer;
      },
    },
  };
}

const send = (
  deps: Parameters<typeof core.sendInboxTemplateCore>[2],
  over: Row = {},
) =>
  core.sendInboxTemplateCore(
    "token",
    {
      conversationId: C,
      templateId: T,
      params: ["Ana", "Escríbenos cuando quieras."],
      ...over,
    },
    deps,
  );

beforeAll(async () => {
  await harness.install();
  core = await import("./template-send");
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

describe("a template that goes out", () => {
  test("it is written as «sending» BEFORE Meta is asked, with the text she will read, then closed as «sent»", async () => {
    const m = meta();
    const result = await send(m.deps);

    expect(m.sent).toHaveLength(1);
    expect(m.sent[0]!.send).toEqual({
      to: PHONE,
      name: "seguimos_por_aqui",
      language: "es",
      bodyParams: ["Ana", "Escríbenos cuando quieras."],
    });
    // When Meta was asked the row was already there, still `sending`.
    expect(m.sent[0]!.rowsThen).toHaveLength(1);
    expect(m.sent[0]!.rowsThen[0]).toMatchObject({
      direction: "out",
      author: "team",
      author_user_id: ADMIN_ID,
      kind: "template",
      body: "Hola Ana, hemos leído tu mensaje. Escríbenos cuando quieras.",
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
      kind: "template",
      text: "Hola Ana, hemos leído tu mensaje. Escríbenos cuando quieras.",
      status: "sent",
      error: null,
      at: NOW.toISOString(),
    });
  });

  test("the conversation is answered: the wait and its alert end, and the list line is the template's text; her window stays as it was", async () => {
    await send(meta().deps);
    expect(tables.whatsapp_conversations[0]).toMatchObject({
      unanswered_since: null,
      alerted_at: null,
      last_message_at: NOW.toISOString(),
      last_message_preview:
        "Hola Ana, hemos leído tu mensaje. Escríbenos cuando quieras.",
      last_message_direction: "out",
      status: "open",
      unread_count: 1,
      // A template does not open the window: only she does.
      last_inbound_at: ago(48 * HOUR),
    });
  });

  test("a client who never wrote (a reaction only) is written to with a template, and the conversation moves", async () => {
    load({
      whatsapp_conversations: [
        conversation({
          last_inbound_at: null,
          unanswered_since: null,
          alerted_at: null,
          last_message_direction: "in",
        }),
      ],
    });
    const result = await send(meta().deps);
    expect(result.ok).toBe(true);
    expect(tables.whatsapp_conversations[0]).toMatchObject({
      last_message_direction: "out",
      last_inbound_at: null,
    });
    expect(warned?.mock.calls).toHaveLength(0);
  });

  test("a template is allowed inside an open window too: the screen only offers it outside", async () => {
    load({
      whatsapp_conversations: [conversation({ last_inbound_at: ago(MIN) })],
    });
    const m = meta();
    expect((await send(m.deps)).ok).toBe(true);
    expect(m.sent).toHaveLength(1);
  });

  test("a template with no placeholders needs no values", async () => {
    load({
      whatsapp_templates: [
        template({ body: "Hemos leído tu mensaje.", param_count: 0 }),
      ],
    });
    const m = meta();
    expect((await send(m.deps, { params: [] })).ok).toBe(true);
    expect(m.sent[0]!.send.bodyParams).toEqual([]);
  });

  test("what she receives is what is stored, word for word: a value is text, never markup, never expanded again", async () => {
    const m = meta();
    await send(m.deps, { params: ["<b>Ana</b> {{2}}", "$& ‮txt"] });
    expect(m.sent[0]!.send.bodyParams).toEqual(["<b>Ana</b> {{2}}", "$& txt"]);
    expect(tables.whatsapp_messages[0]!.body).toBe(
      "Hola <b>Ana</b> {{2}}, hemos leído tu mensaje. $& txt",
    );
  });

  test("a message of hers that arrived while the template was going out still waits for an answer", async () => {
    const m = meta(async () => {
      Object.assign(tables.whatsapp_conversations[0]!, {
        last_inbound_at: ago(5_000),
        last_message_at: ago(5_000),
        last_message_preview: "¿Hola?",
        last_message_direction: "in",
        unanswered_since: ago(48 * HOUR),
      });
      return { status: "sent", providerId: "wamid.OUT1" };
    });
    expect((await send(m.deps)).ok).toBe(true);
    expect(JSON.stringify(warned?.mock.calls)).toContain("was not moved");
    expect(tables.whatsapp_conversations[0]).toMatchObject({
      unanswered_since: ago(48 * HOUR),
      last_message_preview: "¿Hola?",
    });
    expect(tables.whatsapp_messages[0]!.status).toBe("sent");
  });
});

describe("who may be written to: the number that said STOP never is", () => {
  test("a number on the STOP list is `opted_out`: Meta is not asked and nothing is written", async () => {
    load({ whatsapp_suppressed_phones: [{ phone: PHONE, reason: "stop" }] });
    const m = meta();
    expect(await send(m.deps)).toEqual({ ok: false, error: "opted_out" });
    expect(m.sent).toHaveLength(0);
    expect(tables.whatsapp_messages).toHaveLength(0);
    expect(tables.whatsapp_conversations[0]!.unanswered_since).not.toBeNull();
  });

  test("the same inside an OPEN window: a free-text reply may go, a template is a notice", async () => {
    load({
      whatsapp_conversations: [conversation({ last_inbound_at: ago(MIN) })],
      whatsapp_suppressed_phones: [{ phone: PHONE, reason: "stop" }],
    });
    const m = meta();
    expect(await send(m.deps)).toEqual({ ok: false, error: "opted_out" });
    expect(m.sent).toHaveLength(0);
  });

  test("a linked contact with a BAJA on record is `opted_out` even when the number is not on the list", async () => {
    load({
      whatsapp_conversations: [conversation({ contact_id: CONTACT })],
      contacts: [contact({ whatsapp_opted_out_at: ago(24 * HOUR) })],
    });
    const m = meta();
    expect(await send(m.deps)).toEqual({ ok: false, error: "opted_out" });
    expect(m.sent).toHaveLength(0);
    expect(tables.whatsapp_messages).toHaveLength(0);
  });

  test("a conversation linked to NO contact (several share the number) is still held back by the list, which is kept by number", async () => {
    load({
      whatsapp_conversations: [conversation({ contact_id: null })],
      whatsapp_suppressed_phones: [{ phone: PHONE, reason: "stop" }],
    });
    expect((await send(meta().deps)).ok).toBe(false);
  });

  test("another number on the list changes nothing", async () => {
    load({
      whatsapp_suppressed_phones: [{ phone: "+34600999888", reason: "stop" }],
    });
    expect((await send(meta().deps)).ok).toBe(true);
  });

  test("a STOP list that cannot be READ is a failure, never a send", async () => {
    load(
      {},
      {
        fail: ({ table }) => table === "whatsapp_suppressed_phones",
      },
    );
    const m = meta();
    expect(await send(m.deps)).toEqual({ ok: false, error: "failed" });
    expect(m.sent).toHaveLength(0);
    expect(tables.whatsapp_messages).toHaveLength(0);
  });

  test("a contact that cannot be read is a failure, never a send", async () => {
    load(
      { whatsapp_conversations: [conversation({ contact_id: CONTACT })] },
      { fail: ({ table }) => table === "contacts" },
    );
    const m = meta();
    expect(await send(m.deps)).toEqual({ ok: false, error: "failed" });
    expect(m.sent).toHaveLength(0);
  });

  test("a number that cannot be looked up is not written to", async () => {
    load({ whatsapp_conversations: [conversation({ phone: "not a number" })] });
    const m = meta();
    expect(await send(m.deps)).toEqual({ ok: false, error: "opted_out" });
    expect(m.sent).toHaveLength(0);
  });
});

describe("which template: judged on the server, by the rules the picker used", () => {
  test.each([
    ["it does not exist", [] as Row[], { templateId: uuid(999) }],
    ["Meta paused it", [template({ status: "PAUSED" })], {}],
    ["it is not approved yet", [template({ status: "PENDING" })], {}],
    ["it is a MARKETING template", [template({ category: "MARKETING" })], {}],
    [
      "the dashboard cannot fill it",
      [template({ unsupported_reason: "media_header" })],
      {},
    ],
    [
      "it is in English and the conversation is Spanish",
      [template({ language: "en_US" })],
      {},
    ],
    [
      "it has a button with a variable",
      [
        template({
          buttons: [{ type: "URL", text: "Ver", url: "https://e.test/{{1}}" }],
        }),
      ],
      {},
    ],
  ])(
    "%s: `template_unavailable`, nothing written, Meta not asked",
    async (_name, rows, over) => {
      load({ whatsapp_templates: rows });
      const m = meta();
      expect(await send(m.deps, over)).toEqual({
        ok: false,
        error: "template_unavailable",
      });
      expect(m.sent).toHaveLength(0);
      expect(tables.whatsapp_messages).toHaveLength(0);
    },
  );

  test("the conversation's language is her contact's: English for a contact who prefers it", async () => {
    load({
      whatsapp_conversations: [conversation({ contact_id: CONTACT })],
      contacts: [contact({ preferred_language: "en" })],
      whatsapp_templates: [
        template({ language: "en_US", body: "Hi {{1}}. {{2}}" }),
      ],
    });
    const m = meta();
    expect((await send(m.deps)).ok).toBe(true);
    expect(m.sent[0]!.send).toMatchObject({ language: "en_US" });
    // And the Spanish one is not a choice for her.
    load({
      whatsapp_conversations: [conversation({ contact_id: CONTACT })],
      contacts: [contact({ preferred_language: "en" })],
    });
    expect(await send(meta().deps)).toEqual({
      ok: false,
      error: "template_unavailable",
    });
  });

  test("the picker's language wins over the contact's: the person switched it", async () => {
    load({
      whatsapp_conversations: [conversation({ contact_id: CONTACT })],
      contacts: [contact({ preferred_language: "en" })],
    });
    expect((await send(meta().deps, { locale: "es" })).ok).toBe(true);
  });
});

describe("what is typed is checked on the server too", () => {
  test("a wrong number of values, an empty one, one over the limit, and keys it does not know: `invalid`", async () => {
    const m = meta();
    for (const over of [
      { params: ["solo uno"] },
      { params: ["a", "b", "c"] },
      { params: ["a", "   "] },
      { params: ["a", "x".repeat(301)] },
      { params: ["a", "x".repeat(5_000)] },
      { params: "Ana" },
      { params: [1, 2] },
      { status: "sent" },
      { locale: "fr" },
      { templateId: "nope" },
      { conversationId: "nope" },
    ]) {
      expect(await send(m.deps, over)).toEqual({ ok: false, error: "invalid" });
    }
    for (const input of [null, "x", {}, { conversationId: C }]) {
      expect(await core.sendInboxTemplateCore("token", input, m.deps)).toEqual({
        ok: false,
        error: "invalid",
      });
    }
    expect(m.sent).toHaveLength(0);
    expect(tables.whatsapp_messages).toHaveLength(0);
  });

  test("not configured: nothing is read, written or asked", async () => {
    const m = meta();
    expect(await send({ ...m.deps, isConfigured: () => false })).toEqual({
      ok: false,
      error: "not_configured",
    });
    expect(m.sent).toHaveLength(0);
    expect(log).toHaveLength(0);
  });

  test("a conversation that is not there is `not_found`", async () => {
    const m = meta();
    expect(await send(m.deps, { conversationId: uuid(777) })).toEqual({
      ok: false,
      error: "not_found",
    });
    expect(m.sent).toHaveLength(0);
  });

  test("only an administrator, and before the input is even read", async () => {
    const m = meta();
    for (const role of ["staff", "partner", "client", null]) {
      harness.reset();
      state.role = role;
      expect(
        await core.sendInboxTemplateCore("token", { garbage: true }, m.deps),
      ).toEqual({ ok: false, error: "forbidden" });
    }
    expect(m.sent).toHaveLength(0);
    expect(log).toHaveLength(0);
    expect(state.clientMade).toBe(false);
  });
});

describe("when Meta refuses or does not answer", () => {
  test("a refusal is `failed` with Meta's code and reason, and the conversation does not move", async () => {
    const m = meta({
      status: "failed",
      error: "Template is paused",
      code: 132015,
    });
    const result = await send(m.deps);
    expect(result).toMatchObject({ ok: false, error: "failed" });
    expect(tables.whatsapp_messages[0]).toMatchObject({
      status: "failed",
      error: "132015: Template is paused",
      kind: "template",
    });
    expect(tables.whatsapp_conversations[0]!.unanswered_since).not.toBeNull();
    expect(!result.ok && result.message).toMatchObject({
      kind: "template",
      status: "failed",
    });
  });

  test("a failure that does not prove Meta did not take it is `unconfirmed` and NEVER sent again by itself", async () => {
    const m = meta({
      status: "failed",
      error: "The operation timed out",
      ambiguous: true,
    });
    const result = await send(m.deps);
    expect(result).toMatchObject({ ok: false, error: "unconfirmed" });
    expect(m.sent).toHaveLength(1);
    const row = tables.whatsapp_messages[0]!;
    expect(row.status).toBe("failed");
    expect(String(row.error).startsWith(UNCONFIRMED_MARK)).toBe(true);
    expect(tables.whatsapp_conversations[0]!.unanswered_since).not.toBeNull();
    expect(tables.whatsapp_messages).toHaveLength(1);
  });

  test("a client that says nothing is configured after all is `not_configured`, its row failed and not left sending", async () => {
    const result = await send(meta({ status: "skipped" }).deps);
    expect(result).toMatchObject({ ok: false, error: "not_configured" });
    expect(tables.whatsapp_messages[0]!.status).toBe("failed");
  });

  test("a row that cannot be written means nothing was sent", async () => {
    load(
      {},
      {
        fail: ({ table, kind }) =>
          table === "whatsapp_messages" && kind === "insert",
      },
    );
    const m = meta();
    expect(await send(m.deps)).toEqual({ ok: false, error: "failed" });
    expect(m.sent).toHaveLength(0);
  });

  test("a message Meta ACCEPTED whose row cannot be closed is still `ok`, read as unconfirmed, never as a lie", async () => {
    load(
      {},
      {
        fail: ({ table, kind }) =>
          table === "whatsapp_messages" && kind === "update",
      },
    );
    const result = await send(meta().deps);
    expect(result.ok).toBe(true);
    expect(tables.whatsapp_messages[0]!.status).toBe("sending");
    expect(JSON.stringify(quiet?.mock.calls)).toContain("WAS sent");
  });

  test("a call that runs out of time after the row was written is `unconfirmed`: it may have gone out", async () => {
    const m = meta(() => new Promise(() => {}));
    const result = await send({ ...m.deps, deadlineMs: 40 });
    expect(result).toEqual({ ok: false, error: "unconfirmed" });
    expect(m.sent).toHaveLength(1);
    expect(tables.whatsapp_messages[0]!.status).toBe("sending");
  });
});
