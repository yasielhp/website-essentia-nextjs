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
 * What the system already told the person of a conversation, run for real
 * through its door with the session check and the database replaced. What
 * matters: only an administrator reads it; only notices that went to HER (not
 * the professionals' or the office's), only the ones that left; the line the
 * history kept or a campaign's name and nothing else (no payload, no
 * provider id, no template); and what the link on a contact's page is.
 */

const harness = adminHarness();
const { state } = harness;
let context: typeof import("./context");
let quiet: ReturnType<typeof spyOn> | undefined;

const NOW = new Date("2026-12-07T10:00:00.000Z");
const clock = () => NOW;
const HOUR = 3_600_000;
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const C = uuid(101);
const CONTACT = uuid(301);
const B1 = uuid(601);
const PHONE = "+34600112233";

type Tables = {
  whatsapp_conversations: Row[];
  whatsapp_messages: Row[];
  contacts: Row[];
  bookings: Row[];
  booking_events: Row[];
  campaign_recipients: Row[];
  campaigns: Row[];
};
let tables: Tables;
let log: ReturnType<typeof fakeInboxDb>["log"];

const conversation = (over: Row = {}): Row => ({
  id: C,
  phone: PHONE,
  contact_id: CONTACT,
  profile_name: "Ana",
  status: "open",
  handler: "team",
  last_inbound_at: ago(HOUR),
  last_message_at: ago(HOUR),
  last_message_preview: "hola",
  last_message_direction: "in",
  unread_count: 1,
  unanswered_since: ago(HOUR),
  alerted_at: null,
  created_at: ago(2 * HOUR),
  updated_at: ago(HOUR),
  ...over,
});

let serial = 0;
const event = (over: Row = {}): Row => {
  serial += 1;
  return {
    id: uuid(700 + serial),
    booking_id: B1,
    channel: "whatsapp",
    event: "confirmed",
    actor_id: null,
    actor_role: "system",
    recipient_id: null,
    recipient: PHONE,
    status: "sent",
    error: null,
    provider_id: "wamid.SECRET",
    summary: "Confirmación de la cita enviada por WhatsApp",
    payload: { params: ["Ana", "viernes"], secret: "payload-secret" },
    created_at: ago(5 * HOUR),
    delivered_at: null,
    read_at: null,
    ...over,
  };
};

const recipient = (over: Row = {}): Row => {
  serial += 1;
  return {
    id: uuid(800 + serial),
    campaign_id: uuid(901),
    contact_id: null,
    email: null,
    language: "es",
    status: "delivered",
    provider_id: "wamid.CAMPAIGN",
    error: null,
    sent_at: ago(10 * HOUR),
    phone: PHONE,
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
    contacts: [
      {
        id: CONTACT,
        first_name: "Ana",
        last_name: "Pérez",
        email: "Ana@Example.test",
      },
    ],
    bookings: [{ id: B1, contact_id: CONTACT, created_at: ago(50 * HOUR) }],
    booking_events: [],
    campaign_recipients: [],
    campaigns: [
      { id: uuid(901), name: "Navidad", channel: "whatsapp", status: "sent" },
    ],
    ...data,
  };
  const made = fakeInboxDb(tables, { now: clock, ...options });
  log = made.log;
  state.database = made.db;
}

beforeAll(async () => {
  await harness.install();
  context = await import("./context");
});
afterAll(() => harness.restore());
beforeEach(() => {
  harness.reset();
  quiet?.mockRestore();
  quiet = spyOn(console, "error").mockImplementation(() => {});
  load();
});

const read = (input: unknown = { conversationId: C }) =>
  context.readThreadContext("token", input, { clock });

describe("who may read", () => {
  test("only an administrator, and nothing is read for anybody else", async () => {
    for (const role of ["staff", "partner", "client", null]) {
      harness.reset();
      state.role = role;
      expect(await read()).toEqual({ ok: false, error: "forbidden" });
      expect(
        await context.findConversationOfContact("token", CONTACT, { clock }),
      ).toEqual({ ok: false, error: "forbidden" });
    }
    expect(await context.readThreadContext("", { conversationId: C })).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(await context.findConversationOfContact(null, CONTACT)).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(log).toHaveLength(0);
    expect(state.clientMade).toBe(false);
  });
});

describe("the notices of her bookings", () => {
  test("a confirmation that went to her number, in its own words, with how far it got", async () => {
    load({
      booking_events: [
        event({
          status: "read",
          summary: "Confirmación de la cita enviada por WhatsApp",
        }),
      ],
    });
    const reply = await read();
    expect(reply).toEqual({
      ok: true,
      lines: [
        {
          id: `booking:${uuid(701)}`,
          at: ago(5 * HOUR),
          source: "booking",
          channel: "whatsapp",
          title: "Confirmación de la cita enviada por WhatsApp",
          status: "read",
        },
      ],
    });
  });

  test("the number is compared as a number: the history may write it another way", async () => {
    load({ booking_events: [event({ recipient: "0034 600 11 22 33" })] });
    const reply = await read();
    expect(reply.ok && reply.lines).toHaveLength(1);
  });

  test("an email to her address counts, in either case; one to the office or to somebody else does not", async () => {
    load({
      booking_events: [
        event({
          channel: "email",
          recipient: "ana@example.test",
          summary: "Correo de confirmación",
        }),
        event({
          channel: "email",
          recipient: "info@essentiawellnessclub.com",
          summary: "Aviso a la oficina",
        }),
        event({
          channel: "email",
          recipient: null,
          summary: "Sin destinatario",
        }),
      ],
    });
    const reply = await read();
    expect(reply.ok && reply.lines.map((l) => l.title)).toEqual([
      "Correo de confirmación",
    ]);
    expect(reply.ok && reply.lines[0]!.channel).toBe("email");
  });

  test("what went to a professional about her booking is not hers to see in her thread", async () => {
    load({
      booking_events: [
        event({ recipient: "+34611000111", summary: "Aviso a la profesional" }),
      ],
    });
    expect(await read()).toEqual({ ok: true, lines: [] });
  });

  test("only what left: not a skipped notice, a failed one, or a line of the booking's own life", async () => {
    load({
      booking_events: [
        event({ status: "skipped", summary: "No se envió" }),
        event({ status: "failed", summary: "Falló" }),
        event({ status: "done", channel: "system", summary: "Se editó" }),
        event({ channel: "payment", status: "sent", summary: "Pago" }),
        event({ status: "delivered", summary: "Entregado" }),
      ],
    });
    const reply = await read();
    expect(reply.ok && reply.lines.map((l) => l.title)).toEqual(["Entregado"]);
  });

  test("only the bookings of HER contact", async () => {
    load({
      bookings: [
        { id: B1, contact_id: CONTACT, created_at: ago(50 * HOUR) },
        { id: uuid(602), contact_id: uuid(399), created_at: ago(50 * HOUR) },
      ],
      booking_events: [
        event({ summary: "Suyo" }),
        event({ booking_id: uuid(602), summary: "De otra clienta" }),
        event({
          booking_id: uuid(699),
          summary: "De una reserva sin contacto",
        }),
      ],
    });
    const reply = await read();
    expect(reply.ok && reply.lines.map((l) => l.title)).toEqual(["Suyo"]);
  });

  test("with no contact there is no booking history to read, and the campaigns still show", async () => {
    load({
      whatsapp_conversations: [conversation({ contact_id: null })],
      booking_events: [event()],
      campaign_recipients: [recipient()],
    });
    const reply = await read();
    expect(reply.ok && reply.lines.map((l) => l.source)).toEqual(["campaign"]);
    expect(log.some((q) => q.table === "booking_events")).toBe(false);
  });

  test("a summary is one line of plain text, cut short", async () => {
    load({
      booking_events: [event({ summary: `<b>Hola</b>\n${"x".repeat(500)}` })],
    });
    const reply = await read();
    const title = reply.ok ? reply.lines[0]!.title : "";
    expect(title.startsWith("<b>Hola</b> xxx")).toBe(true);
    expect(title).not.toContain("\n");
    expect(Array.from(title).length).toBeLessThanOrEqual(200);
  });
});

describe("the campaigns that wrote to her", () => {
  test("by her number, with the campaign's name; opened is read", async () => {
    load({
      campaign_recipients: [
        recipient({ status: "opened", sent_at: ago(10 * HOUR) }),
        recipient({ status: "sent", sent_at: ago(20 * HOUR) }),
      ],
    });
    const reply = await read();
    expect(reply.ok && reply.lines.map((l) => [l.title, l.status])).toEqual([
      ["Navidad", "sent"],
      ["Navidad", "read"],
    ]);
  });

  test("not one that did not leave, one to another number, or one of an email campaign", async () => {
    load({
      campaign_recipients: [
        recipient({ status: "queued" }),
        recipient({ status: "failed" }),
        recipient({ status: "bounced" }),
        recipient({ phone: "+34699999999" }),
        recipient({ campaign_id: uuid(902) }),
        recipient({ sent_at: null }),
        recipient({ status: "delivered" }),
      ],
      campaigns: [
        { id: uuid(901), name: "Navidad", channel: "whatsapp", status: "sent" },
        { id: uuid(902), name: "Boletín", channel: "email", status: "sent" },
      ],
    });
    const reply = await read();
    expect(reply.ok && reply.lines).toHaveLength(1);
    expect(reply.ok && reply.lines[0]!.status).toBe("delivered");
  });
});

describe("the whole context", () => {
  test("oldest first, the two sources merged by time; at most forty, the latest", async () => {
    load({
      booking_events: Array.from({ length: 30 }, (_, i) =>
        event({ summary: `Aviso ${i}`, created_at: ago((100 + i) * HOUR) }),
      ),
      campaign_recipients: Array.from({ length: 30 }, (_, i) =>
        recipient({ sent_at: ago((50 + i) * HOUR) }),
      ),
    });
    const reply = await read();
    if (!reply.ok) throw new Error("expected lines");
    expect(reply.lines).toHaveLength(context.CONTEXT_LINES);
    const times = reply.lines.map((l) => Date.parse(l.at));
    expect(times).toEqual([...times].sort((a, b) => a - b));
    // The latest forty: all 30 campaigns (the more recent) and the 10 most recent notices.
    expect(reply.lines.filter((l) => l.source === "campaign")).toHaveLength(30);
    expect(reply.lines.filter((l) => l.source === "booking")).toHaveLength(10);
  });

  test("nothing but the line, when, where and how far: no payload, no provider id, no error, no template", async () => {
    load({
      booking_events: [event()],
      campaign_recipients: [recipient()],
    });
    const reply = await read();
    const text = JSON.stringify(reply);
    expect(text).not.toMatch(/payload-secret|wamid|SECRET|params/);
    if (reply.ok) {
      for (const line of reply.lines) {
        expect(Object.keys(line).sort()).toEqual([
          "at",
          "channel",
          "id",
          "source",
          "status",
          "title",
        ]);
      }
    }
  });

  test("no context is an empty list", async () => {
    expect(await read()).toEqual({ ok: true, lines: [] });
  });

  test("it only reads: no query of it writes", async () => {
    load({ booking_events: [event()], campaign_recipients: [recipient()] });
    await read();
    for (const query of log) {
      expect(
        query.chain.some((s) =>
          ["insert", "update", "upsert", "delete"].includes(s.name),
        ),
      ).toBe(false);
    }
  });
});

describe("what is refused", () => {
  test("input it does not know, an id that is not one, and a conversation that is not there", async () => {
    expect(await read({ conversationId: C, extra: 1 })).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(await read({ conversationId: "nope" })).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(await read({ conversationId: uuid(999) })).toEqual({
      ok: false,
      error: "not_found",
    });
  });

  test("a database that fails is `failed`, and says nothing of why", async () => {
    load(
      { booking_events: [event()] },
      { fail: ({ table }) => table === "booking_events" },
    );
    expect(await read()).toEqual({ ok: false, error: "failed" });
  });
});

describe("the conversation of a contact", () => {
  test("the one she has, or none", async () => {
    expect(
      await context.findConversationOfContact("token", CONTACT, { clock }),
    ).toEqual({ ok: true, conversationId: C });
    expect(
      await context.findConversationOfContact("token", uuid(399), { clock }),
    ).toEqual({ ok: true, conversationId: null });
  });

  test("the one with the latest message when a number was re-linked", async () => {
    load({
      whatsapp_conversations: [
        conversation({ id: uuid(110), last_message_at: ago(100 * HOUR) }),
        conversation({ id: uuid(111), last_message_at: ago(2 * HOUR) }),
        conversation({ id: uuid(112), last_message_at: null }),
      ],
    });
    expect(
      await context.findConversationOfContact("token", CONTACT, { clock }),
    ).toEqual({ ok: true, conversationId: uuid(111) });
  });

  test("an id that is no id is `invalid`, and a database that fails is `failed`", async () => {
    expect(
      await context.findConversationOfContact("token", "nope", { clock }),
    ).toEqual({ ok: false, error: "invalid" });
    load({}, { fail: () => true });
    expect(
      await context.findConversationOfContact("token", CONTACT, { clock }),
    ).toEqual({ ok: false, error: "failed" });
  });
});
