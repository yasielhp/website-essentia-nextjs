import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { adminHarness } from "@/lib/whatsapp/inbox/admin-harness";
import {
  fakeInboxDb,
  uuid,
  type Row,
} from "@/lib/whatsapp/inbox/fake-inbox-db";

/**
 * The actions of the WhatsApp inbox, run for real through their door with the
 * session check and the database replaced and Meta's `fetch` a fake. What
 * matters: they are administrators' alone (everybody else gets `forbidden`
 * before anything is read or sent), their input is strict, the answer is
 * `{ ok: true, ... }` or `{ ok: false, error }` with one of the contract's
 * keys, and the module is a thin door that exports async functions only.
 */

const harness = adminHarness();
const { state } = harness;
let actions: typeof import("./whatsapp-inbox");
let quiet: ReturnType<typeof spyOn> | undefined;
let warned: ReturnType<typeof spyOn> | undefined;

const MIN = 60_000;
const HOUR = 3_600_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const C = uuid(101);

let tables: {
  whatsapp_conversations: Row[];
  whatsapp_messages: Row[];
  whatsapp_templates: Row[];
  whatsapp_suppressed_phones: Row[];
};
let log: ReturnType<typeof fakeInboxDb>["log"];

function conversation(over: Row = {}): Row {
  return {
    id: C,
    phone: "+34600112233",
    contact_id: null,
    profile_name: "Ana",
    status: "open",
    handler: "team",
    last_inbound_at: ago(2 * HOUR),
    last_message_at: ago(2 * HOUR),
    last_message_preview: "¿Tenéis hueco?",
    last_message_direction: "in",
    unread_count: 3,
    unanswered_since: ago(2 * HOUR),
    alerted_at: ago(HOUR),
    created_at: ago(3 * HOUR),
    updated_at: ago(2 * HOUR),
    ...over,
  };
}

/** The queries of a test that write: anything but a plain read. */
const writesOf = (queries: typeof log) =>
  queries.filter((q) =>
    q.chain.some((step) =>
      ["insert", "update", "upsert", "delete"].includes(step.name),
    ),
  );

const T = uuid(401);
/** An approved utility template in Spanish with two fields. */
function template(over: Row = {}): Row {
  return {
    id: T,
    name: "seguimos_por_aqui",
    language: "es",
    category: "UTILITY",
    status: "APPROVED",
    body: "Hola {{1}}, hemos leído tu mensaje. {{2}}",
    param_count: 2,
    unsupported_reason: null,
    buttons: [],
    ...over,
  };
}

function load(
  conversations: Row[] = [conversation()],
  more: { templates?: Row[]; suppressed?: Row[] } = {},
) {
  tables = {
    whatsapp_conversations: conversations,
    whatsapp_messages: [],
    whatsapp_templates: more.templates ?? [template()],
    whatsapp_suppressed_phones: more.suppressed ?? [],
  };
  const made = fakeInboxDb(tables);
  log = made.log;
  state.database = made.db;
}

// ── Meta's side: a fake `fetch`, and the variables that make WhatsApp "set up".

const ENV_KEYS = ["WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID"] as const;
const saved: Record<string, string | undefined> = {};
const realFetch = globalThis.fetch;
let network: { url: string; body: unknown }[] = [];

function configure(on: boolean) {
  for (const key of ENV_KEYS) {
    if (on) process.env[key] = key === "WHATSAPP_PHONE_NUMBER_ID" ? "111" : "t";
    else delete process.env[key];
  }
}

/** Meta answers with these, in turn; any request beyond them is an error. */
function meta(...answers: Response[]) {
  network = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    network.push({
      url: String(url),
      body: init?.body ? JSON.parse(String(init.body)) : null,
    });
    const next = answers.shift();
    if (!next) throw new Error("the network must not be reached");
    return next;
  }) as unknown as typeof fetch;
}

beforeAll(async () => {
  for (const key of ENV_KEYS) saved[key] = process.env[key];
  await harness.install();
  actions = await import("./whatsapp-inbox");
});

afterAll(() => {
  harness.restore();
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

beforeEach(() => {
  harness.reset();
  quiet?.mockRestore();
  warned?.mockRestore();
  quiet = spyOn(console, "error").mockImplementation(() => {});
  warned = spyOn(console, "warn").mockImplementation(() => {});
  configure(true);
  // The default: Meta must not be reached.
  meta();
  load();
});

afterEach(() => {
  globalThis.fetch = realFetch;
  // A spy that is not put back is the next file's: `spyOn` on a method already
  // spied hands back the same mock, with its calls.
  quiet?.mockRestore();
  warned?.mockRestore();
  quiet = undefined;
  warned = undefined;
});

const reply = { body: "Hola Ana, sí tenemos hueco." };
const SEND = { conversationId: C, ...reply };
const MARK = { conversationId: C };
const STATUS = { conversationId: C, status: "closed" };
const TEMPLATE = {
  conversationId: C,
  templateId: T,
  params: ["Ana", "Escríbenos cuando quieras."],
};

/** Each action with an input that is valid, to call as anybody. */
const ACTIONS = [
  {
    name: "sendInboxReply",
    call: (token: string | null) => actions.sendInboxReply(token, SEND),
  },
  {
    name: "sendInboxTemplate",
    call: (token: string | null) => actions.sendInboxTemplate(token, TEMPLATE),
  },
  {
    name: "markInboxRead",
    call: (token: string | null) => actions.markInboxRead(token, MARK),
  },
  {
    name: "setInboxConversationStatus",
    call: (token: string | null) =>
      actions.setInboxConversationStatus(token, STATUS),
  },
];

describe("the module is a thin door", () => {
  const source = readFileSync(
    join(import.meta.dir, "whatsapp-inbox.ts"),
    "utf8",
  );
  // Comments say what the door does; the code is what it is.
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "");

  test("a module of actions: it opens with the directive and exports async functions and nothing else", () => {
    expect(source.trimStart().startsWith('"use server"')).toBe(true);
    const exported = code.match(/^export\s+.*$/gm) ?? [];
    expect(exported.length).toBe(4);
    for (const line of exported) {
      expect(line).toMatch(/^export async function \w+\($/);
    }
    // No type, constant or class leaves a "use server" module.
    expect(code).not.toMatch(
      /^export\s+(type|interface|const|let|var|class|default)\b/m,
    );
    expect(code).not.toMatch(/^export\s*\{/m);
    expect(code).not.toMatch(/export\s+type/);
    expect(Object.keys(actions).sort()).toEqual([
      "markInboxRead",
      "sendInboxReply",
      "sendInboxTemplate",
      "setInboxConversationStatus",
    ]);
  });

  test("every action only hands the token and the input to its core: no rules of its own", () => {
    const bodies = [
      ...code.matchAll(/export async function \w+\([\s\S]*?\n\}/g),
    ];
    expect(bodies).toHaveLength(4);
    for (const [body] of bodies) {
      expect(body).toMatch(/accessToken: string \| null,\s*input: unknown/);
      expect(body).toMatch(/return \w+\(accessToken, input\);/);
      // One statement: no if, no query, no await.
      expect(body).not.toMatch(/\bif\b|\bawait\b|\.from\(|\.rpc\(/);
    }
  });
});

describe("who may act", () => {
  for (const action of ACTIONS) {
    test(`${action.name}: only an administrator; anybody else is \`forbidden\` and nothing is read, written or sent`, async () => {
      for (const role of ["staff", "partner", "client", null]) {
        harness.reset();
        state.role = role;
        expect(await action.call("token")).toEqual({
          ok: false,
          error: "forbidden",
        });
      }
      expect(log).toHaveLength(0);
      expect(state.clientMade).toBe(false);
      expect(network).toEqual([]);
    });

    test(`${action.name}: no token is the same answer`, async () => {
      expect(await action.call(null)).toEqual({
        ok: false,
        error: "forbidden",
      });
      expect(log).toHaveLength(0);
      expect(network).toEqual([]);
    });

    test(`${action.name}: the role asked for is the administrator's`, async () => {
      await action.call("token");
      expect(state.asked.length).toBeGreaterThan(0);
      for (const asked of state.asked) expect(asked.allowed).toEqual(["admin"]);
    });
  }

  test("the role is asked before a bad input is even looked at", async () => {
    state.role = "staff";
    expect(await actions.sendInboxReply("t", { nope: true })).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(await actions.sendInboxTemplate("t", { nope: true })).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(await actions.markInboxRead("t", 7)).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(await actions.setInboxConversationStatus("t", null)).toEqual({
      ok: false,
      error: "forbidden",
    });
  });
});

describe("the input is strict", () => {
  test("sendInboxReply: a key more, a missing one, an id that is no id and a text that is empty or too long are `invalid`, and Meta is not asked", async () => {
    for (const input of [
      { ...SEND, extra: 1 },
      { conversationId: C },
      { body: "hola" },
      { conversationId: "nope", body: "hola" },
      { conversationId: C, body: "" },
      { conversationId: C, body: "   \n " },
      { conversationId: C, body: "a".repeat(4097) },
      { conversationId: C, body: 7 },
      null,
      "text",
    ]) {
      expect(await actions.sendInboxReply("t", input)).toEqual({
        ok: false,
        error: "invalid",
      });
    }
    expect(network).toEqual([]);
    expect(writesOf(log)).toHaveLength(0);
  });

  test("sendInboxTemplate: a key more, a missing one, ids that are no ids, values that are not text, a language that is not one of the two", async () => {
    for (const input of [
      { ...TEMPLATE, extra: 1 },
      { conversationId: C, templateId: T },
      { conversationId: C, params: [] },
      { conversationId: "nope", templateId: T, params: [] },
      { conversationId: C, templateId: "nope", params: [] },
      { ...TEMPLATE, params: "Ana" },
      { ...TEMPLATE, params: [1, 2] },
      { ...TEMPLATE, locale: "fr" },
      { ...TEMPLATE, params: ["Ana"] },
      { ...TEMPLATE, params: ["Ana", " "] },
      null,
      "text",
    ]) {
      expect(await actions.sendInboxTemplate("t", input)).toEqual({
        ok: false,
        error: "invalid",
      });
    }
    expect(network).toEqual([]);
    expect(writesOf(log)).toHaveLength(0);
  });

  test("markInboxRead: a key more, an id that is no id, a `seenAt` that is no instant", async () => {
    for (const input of [
      { ...MARK, extra: 1 },
      {},
      { conversationId: "nope" },
      { conversationId: C, seenAt: "yesterday" },
      { conversationId: C, seenAt: "2026-12-07T10:00:00Z') or (1=1" },
      "text",
    ]) {
      expect(await actions.markInboxRead("t", input)).toEqual({
        ok: false,
        error: "invalid",
      });
    }
    expect(writesOf(log)).toHaveLength(0);
  });

  test("setInboxConversationStatus: a status that is neither, a key more, an id that is no id", async () => {
    for (const input of [
      { ...STATUS, extra: 1 },
      { conversationId: C, status: "deleted" },
      { conversationId: C },
      { conversationId: "nope", status: "open" },
      { conversationId: C, status: "CLOSED" },
    ]) {
      expect(await actions.setInboxConversationStatus("t", input)).toEqual({
        ok: false,
        error: "invalid",
      });
    }
    expect(writesOf(log)).toHaveLength(0);
  });
});

describe("sendInboxReply", () => {
  test("inside the window it reaches Meta once and answers the message as sent", async () => {
    meta(
      new Response(JSON.stringify({ messages: [{ id: "wamid.OUT1" }] }), {
        status: 200,
      }),
    );
    const answer = await actions.sendInboxReply("t", SEND);
    expect(answer.ok).toBe(true);
    if (!answer.ok) return;
    expect(answer.message).toMatchObject({
      direction: "out",
      author: "team",
      kind: "text",
      text: reply.body,
      status: "sent",
    });
    expect(network).toHaveLength(1);
    expect(network[0]!.url).toBe(
      "https://graph.facebook.com/v21.0/111/messages",
    );
    // The conversation is answered: its wait ends.
    const moved = tables.whatsapp_conversations[0]!;
    expect(moved.unanswered_since).toBeNull();
    expect(moved.last_message_direction).toBe("out");
  });

  test("a window that closed is `window_closed` and Meta is never asked", async () => {
    load([conversation({ last_inbound_at: ago(25 * HOUR) })]);
    expect(await actions.sendInboxReply("t", SEND)).toEqual({
      ok: false,
      error: "window_closed",
    });
    expect(network).toEqual([]);
    expect(tables.whatsapp_messages).toHaveLength(0);
  });

  test("a conversation that does not exist is `not_found`", async () => {
    load([]);
    expect(await actions.sendInboxReply("t", SEND)).toEqual({
      ok: false,
      error: "not_found",
    });
    expect(network).toEqual([]);
  });

  test("without WhatsApp credentials it is `not_configured`, before anything is written", async () => {
    configure(false);
    expect(await actions.sendInboxReply("t", SEND)).toEqual({
      ok: false,
      error: "not_configured",
    });
    expect(tables.whatsapp_messages).toHaveLength(0);
    expect(network).toEqual([]);
  });

  test("an answer from Meta that does not prove it did not take the message is `unconfirmed`, and it is not sent again", async () => {
    meta(new Response("bad gateway", { status: 502 }));
    const answer = await actions.sendInboxReply("t", SEND);
    expect(answer.ok).toBe(false);
    if (answer.ok) return;
    expect(answer.error).toBe("unconfirmed");
    expect(answer.message?.status).toBe("failed");
    expect(network).toHaveLength(1);
  });

  test("a refusal that says the window is closed is `window_closed`", async () => {
    meta(
      new Response(
        JSON.stringify({
          error: { code: 131047, message: "Re-engagement message" },
        }),
        { status: 400 },
      ),
    );
    const answer = await actions.sendInboxReply("t", SEND);
    expect(answer.ok).toBe(false);
    if (!answer.ok) expect(answer.error).toBe("window_closed");
  });
});

describe("sendInboxTemplate", () => {
  /** Meta's answer to a template sent: the message is accepted. */
  const accepted = () =>
    new Response(JSON.stringify({ messages: [{ id: "wamid.OUT2" }] }), {
      status: 200,
    });

  test("with the window closed it reaches Meta once with the template, in its own language, and answers the message as sent", async () => {
    load([conversation({ last_inbound_at: ago(30 * HOUR) })]);
    meta(accepted());
    const answer = await actions.sendInboxTemplate("t", TEMPLATE);
    expect(answer.ok).toBe(true);
    if (!answer.ok) return;
    expect(answer.message).toMatchObject({
      direction: "out",
      author: "team",
      kind: "template",
      text: "Hola Ana, hemos leído tu mensaje. Escríbenos cuando quieras.",
      status: "sent",
    });
    expect(network).toHaveLength(1);
    expect(network[0]!.url).toBe(
      "https://graph.facebook.com/v21.0/111/messages",
    );
    expect(network[0]!.body).toEqual({
      messaging_product: "whatsapp",
      to: "+34600112233",
      type: "template",
      template: {
        name: "seguimos_por_aqui",
        language: { code: "es" },
        components: [
          {
            type: "body",
            parameters: [
              { type: "text", text: "Ana" },
              { type: "text", text: "Escríbenos cuando quieras." },
            ],
          },
        ],
      },
    });
    // The conversation is answered: its wait ends.
    expect(tables.whatsapp_conversations[0]).toMatchObject({
      unanswered_since: null,
      last_message_direction: "out",
    });
  });

  test("a number that said STOP is `opted_out` and Meta is never asked", async () => {
    load([conversation({ last_inbound_at: ago(30 * HOUR) })], {
      suppressed: [{ phone: "+34600112233", reason: "stop" }],
    });
    expect(await actions.sendInboxTemplate("t", TEMPLATE)).toEqual({
      ok: false,
      error: "opted_out",
    });
    expect(network).toEqual([]);
    expect(tables.whatsapp_messages).toHaveLength(0);
  });

  test("a template that is not approved any more is `template_unavailable` and Meta is never asked", async () => {
    load([conversation()], { templates: [template({ status: "PAUSED" })] });
    expect(await actions.sendInboxTemplate("t", TEMPLATE)).toEqual({
      ok: false,
      error: "template_unavailable",
    });
    expect(network).toEqual([]);
  });

  test("without WhatsApp credentials it is `not_configured`, before anything is written", async () => {
    configure(false);
    expect(await actions.sendInboxTemplate("t", TEMPLATE)).toEqual({
      ok: false,
      error: "not_configured",
    });
    expect(tables.whatsapp_messages).toHaveLength(0);
    expect(network).toEqual([]);
  });

  test("an answer from Meta that does not prove it did not take the template is `unconfirmed`, and it is not sent again", async () => {
    meta(new Response("bad gateway", { status: 502 }));
    const answer = await actions.sendInboxTemplate("t", TEMPLATE);
    expect(answer.ok).toBe(false);
    if (answer.ok) return;
    expect(answer.error).toBe("unconfirmed");
    expect(answer.message?.status).toBe("failed");
    expect(answer.message?.kind).toBe("template");
    expect(network).toHaveLength(1);
  });

  test("a conversation that does not exist is `not_found`", async () => {
    load([]);
    expect(await actions.sendInboxTemplate("t", TEMPLATE)).toEqual({
      ok: false,
      error: "not_found",
    });
    expect(network).toEqual([]);
  });
});

describe("markInboxRead", () => {
  test("marks the conversation read", async () => {
    expect(await actions.markInboxRead("t", MARK)).toEqual({
      ok: true,
      marked: true,
    });
    expect(tables.whatsapp_conversations[0]!.unread_count).toBe(0);
  });

  test("with `seenAt`, a message that came after what the screen drew stays unread", async () => {
    const lastInbound = String(
      tables.whatsapp_conversations[0]!.last_inbound_at,
    );
    const seen = new Date(Date.parse(lastInbound) - MIN).toISOString();
    expect(await actions.markInboxRead("t", { ...MARK, seenAt: seen })).toEqual(
      { ok: true, marked: false },
    );
    expect(tables.whatsapp_conversations[0]!.unread_count).toBe(3);
    // And with what it did draw, it lands.
    expect(
      await actions.markInboxRead("t", { ...MARK, seenAt: lastInbound }),
    ).toEqual({ ok: true, marked: true });
  });

  test("a conversation that does not exist is `not_found`", async () => {
    load([]);
    expect(await actions.markInboxRead("t", MARK)).toEqual({
      ok: false,
      error: "not_found",
    });
  });
});

describe("setInboxConversationStatus", () => {
  test("closing ends the wait and the alert and reads what was unread", async () => {
    expect(await actions.setInboxConversationStatus("t", STATUS)).toEqual({
      ok: true,
      status: "closed",
    });
    expect(tables.whatsapp_conversations[0]).toMatchObject({
      status: "closed",
      unanswered_since: null,
      alerted_at: null,
      unread_count: 0,
    });
  });

  test("opening again only opens it", async () => {
    load([conversation({ status: "closed", unanswered_since: null })]);
    expect(
      await actions.setInboxConversationStatus("t", {
        conversationId: C,
        status: "open",
      }),
    ).toEqual({ ok: true, status: "open" });
    expect(tables.whatsapp_conversations[0]).toMatchObject({
      status: "open",
      unanswered_since: null,
    });
  });

  test("a conversation that does not exist is `not_found`", async () => {
    load([]);
    expect(await actions.setInboxConversationStatus("t", STATUS)).toEqual({
      ok: false,
      error: "not_found",
    });
  });
});

describe("a failure says one word", () => {
  test("a database that fails is `failed` for each action, with nothing of the database in the answer", async () => {
    const made = fakeInboxDb(
      {
        whatsapp_conversations: [conversation()],
        whatsapp_messages: [],
        whatsapp_templates: [template()],
        whatsapp_suppressed_phones: [],
      },
      { fail: () => true },
    );
    state.database = made.db;
    for (const action of ACTIONS) {
      const answer = await action.call("t");
      expect(answer).toEqual({ ok: false, error: "failed" });
    }
    expect(network).toEqual([]);
  });
});
