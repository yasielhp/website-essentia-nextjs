import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";
import { adminHarness } from "./admin-harness";
import { fakeInboxDb, uuid, type Row } from "./fake-inbox-db";

/**
 * The templates the picker offers (`listInboxTemplates`), run for real through
 * its door with the session check and the database replaced. What matters: only
 * an administrator reads it, only what may really be sent is offered, in the
 * language of the conversation (or the one the screen asks for), and a number
 * that said STOP is told so instead of being offered a form.
 */

const harness = adminHarness();
const { state } = harness;
let read: typeof import("./read");
let quiet: ReturnType<typeof spyOn> | undefined;

const NOW = new Date("2026-12-07T10:00:00.000Z");
const clock = () => NOW;
const C = uuid(101);
const CONTACT = uuid(301);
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

const conversation = (over: Row = {}): Row => ({
  id: C,
  phone: PHONE,
  contact_id: null,
  profile_name: null,
  status: "open",
  handler: "team",
  last_inbound_at: null,
  last_message_at: null,
  last_message_preview: null,
  last_message_direction: null,
  unread_count: 0,
  unanswered_since: null,
  alerted_at: null,
  created_at: NOW.toISOString(),
  updated_at: NOW.toISOString(),
  ...over,
});

let serial = 0;
const template = (over: Row = {}): Row => {
  serial += 1;
  return {
    id: uuid(400 + serial),
    meta_id: null,
    name: `plantilla_${serial}`,
    language: "es",
    category: "UTILITY",
    status: "APPROVED",
    header_format: null,
    header_text: null,
    body: "Hola {{1}}, seguimos por aquí.",
    footer_text: null,
    buttons: [],
    param_count: 1,
    example_params: [],
    rejection_reason: null,
    unsupported_reason: null,
    synced_at: null,
    created_by: null,
    created_at: NOW.toISOString(),
    updated_at: NOW.toISOString(),
    ...over,
  };
};

function load(
  data: Partial<Tables> = {},
  options: Parameters<typeof fakeInboxDb>[1] = {},
) {
  tables = {
    whatsapp_conversations: [conversation()],
    whatsapp_messages: [],
    contacts: [],
    whatsapp_templates: [],
    whatsapp_suppressed_phones: [],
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
  load();
});

const list = (input: unknown = { conversationId: C }) =>
  read.listInboxTemplates("token", input, { clock });

describe("who may read", () => {
  test("only an administrator, and nothing is read for anybody else", async () => {
    load({ whatsapp_templates: [template()] });
    for (const role of ["staff", "partner", "client", null]) {
      harness.reset();
      state.role = role;
      expect(await list()).toEqual({ ok: false, error: "forbidden" });
    }
    expect(await read.listInboxTemplates("", { conversationId: C })).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(log).toHaveLength(0);
    expect(state.clientMade).toBe(false);
  });
});

describe("what is offered", () => {
  test("the approved utility templates of the language, by name, with what is needed to fill them in", async () => {
    const b = template({ name: "b_plantilla", language: "es_ES" });
    const a = template({
      name: "a_plantilla",
      body: "Hola {{1}}. {{2}}",
      param_count: 2,
    });
    load({ whatsapp_templates: [b, a] });
    const reply = await list();
    expect(reply).toEqual({
      ok: true,
      locale: "es",
      blocked: false,
      templates: [
        {
          id: a.id as string,
          name: "a_plantilla",
          language: "es",
          body: "Hola {{1}}. {{2}}",
          paramCount: 2,
        },
        {
          id: b.id as string,
          name: "b_plantilla",
          language: "es_ES",
          body: "Hola {{1}}, seguimos por aquí.",
          paramCount: 1,
        },
      ],
    });
  });

  test("nothing Meta has not approved, nothing marketing, nothing the dashboard cannot fill, nothing in the other language", async () => {
    load({
      whatsapp_templates: [
        template({ status: "PENDING" }),
        template({ status: "PAUSED" }),
        template({ category: "MARKETING" }),
        template({ unsupported_reason: "header_variable" }),
        template({ language: "en_US" }),
        template({
          buttons: [{ type: "URL", text: "Ver", url: "https://e.test/{{1}}" }],
        }),
      ],
    });
    expect(await list()).toMatchObject({ ok: true, templates: [] });
  });

  test("the language is her contact's: English for a contact who prefers it, Spanish when there is none", async () => {
    const es = template({ language: "es" });
    const en = template({ language: "en_US", name: "followup_en" });
    load({
      whatsapp_conversations: [conversation({ contact_id: CONTACT })],
      contacts: [
        {
          id: CONTACT,
          first_name: "Ana",
          last_name: null,
          preferred_language: "en",
          whatsapp_opted_out_at: null,
        },
      ],
      whatsapp_templates: [es, en],
    });
    const reply = await list();
    expect(reply).toMatchObject({ ok: true, locale: "en", blocked: false });
    expect(reply.ok && reply.templates.map((t) => t.id)).toEqual([
      en.id as string,
    ]);
  });

  test("the screen may ask for the other language", async () => {
    const es = template({ language: "es" });
    const en = template({ language: "en_US", name: "followup_en" });
    load({ whatsapp_templates: [es, en] });
    const reply = await list({ conversationId: C, locale: "en" });
    expect(reply).toMatchObject({ ok: true, locale: "en" });
    expect(reply.ok && reply.templates.map((t) => t.id)).toEqual([
      en.id as string,
    ]);
  });
});

describe("a number that said STOP is told so, and offered nothing", () => {
  test("on the list, which is kept by number", async () => {
    load({
      whatsapp_templates: [template()],
      whatsapp_suppressed_phones: [{ phone: PHONE, reason: "stop" }],
    });
    expect(await list()).toEqual({
      ok: true,
      locale: "es",
      templates: [],
      blocked: true,
    });
  });

  test("on its contact", async () => {
    load({
      whatsapp_conversations: [conversation({ contact_id: CONTACT })],
      contacts: [
        {
          id: CONTACT,
          first_name: "Ana",
          last_name: null,
          preferred_language: "es",
          whatsapp_opted_out_at: NOW.toISOString(),
        },
      ],
      whatsapp_templates: [template()],
    });
    expect(await list()).toMatchObject({
      ok: true,
      templates: [],
      blocked: true,
    });
  });

  test("a STOP list that cannot be read fails the read: nothing is offered on a list nobody read", async () => {
    load(
      { whatsapp_templates: [template()] },
      { fail: ({ table }) => table === "whatsapp_suppressed_phones" },
    );
    expect(await list()).toEqual({ ok: false, error: "failed" });
  });
});

describe("what is refused", () => {
  test("input it does not know, an id that is not one, and a conversation that is not there", async () => {
    expect(await list({ conversationId: C, status: "x" })).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(await list({ conversationId: "nope" })).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(await list({ conversationId: C, locale: "fr" })).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(await list({ conversationId: uuid(999) })).toEqual({
      ok: false,
      error: "not_found",
    });
  });

  test("a database that fails is `failed`, and says nothing of why", async () => {
    load({}, { fail: ({ table }) => table === "whatsapp_templates" });
    expect(await list()).toEqual({ ok: false, error: "failed" });
  });
});
