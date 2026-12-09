import { describe, expect, spyOn, test } from "bun:test";
import { fakeInboxDb, uuid, type Row } from "./fake-inbox-db";
import {
  recordInboundMessage,
  recordInboundPayload,
  recordInboxStatus,
  uniqueContactFor,
  withinDeadline,
} from "./store";
import { readInboundMessage } from "./inbound";

/**
 * What the webhook records of the inbox, run for real with the database
 * replaced (`fake-inbox-db.ts`, which carries the SQL function's own logic).
 * What matters: a message Meta delivers twice counts once, a bad message costs
 * only itself, a conversation is linked to a contact only when exactly one
 * owns the number, and a delivery state never moves a message backwards.
 */

const SECONDS = (iso: string) => String(Date.parse(iso) / 1000);
const NOW = () => new Date("2026-12-07T10:00:00.000Z");

const text = (id: string, from: string, body: string, at?: string) => ({
  id,
  from,
  type: "text",
  text: { body },
  ...(at ? { timestamp: SECONDS(at) } : {}),
});

const value = (messages: unknown[], contacts?: unknown[]) => ({
  messages,
  ...(contacts ? { contacts } : {}),
});

/** A contact look-up that could not be made: what is stored is left as it is. */
const NOT_READ = { resolved: false } as const;

function setup(contacts: Row[] = []) {
  const tables = {
    whatsapp_conversations: [] as Row[],
    whatsapp_messages: [] as Row[],
    contacts,
  };
  const made = fakeInboxDb(tables, { now: NOW });
  return { tables, ...made };
}

describe("which contact owns a number", () => {
  const contacts = [
    { id: "c-1", phone: "600 11 22 33" },
    { id: "c-2", phone: "+34 611 000 111" },
    { id: "c-3", phone: null },
    { id: "c-ad", phone: "+376 312 345" },
    { id: "c-es", phone: "376312345" },
  ];

  test("exactly one contact links it, however the phone was typed", () => {
    expect(uniqueContactFor("+34600112233", contacts)).toBe("c-1");
    expect(uniqueContactFor("+34611000111", contacts)).toBe("c-2");
  });

  test("none leaves it unlinked", () => {
    expect(uniqueContactFor("+34699999999", contacts)).toBeNull();
    expect(uniqueContactFor("+34600112233", [])).toBeNull();
  });

  test("two contacts with one number leave it unlinked: guessing would show one client the name of another", () => {
    expect(
      uniqueContactFor("+34600112233", [
        { id: "a", phone: "600112233" },
        { id: "b", phone: "+34 600 11 22 33" },
      ]),
    ).toBeNull();
  });

  test("a nine-digit international number is not given the Spanish prefix", () => {
    expect(uniqueContactFor("+376312345", contacts)).toBe("c-ad");
  });
});

describe("recording one message", () => {
  test("it sends all eleven arguments by name, null and never undefined, with the preview of its kind", async () => {
    const { db, rpcs } = setup();
    const message = readInboundMessage(
      {
        id: "wamid.IMG",
        from: "34600112233",
        type: "image",
        image: {
          id: "5551234",
          mime_type: "image/jpeg",
          sha256: "abcdefabcdefabcdefabcdef",
          caption: "mi cita",
        },
        timestamp: SECONDS("2026-12-07T09:00:00.000Z"),
      },
      [{ wa_id: "34600112233", profile: { name: "Ana" } }],
    )!;
    const recorded = await recordInboundMessage(db, message, {
      resolved: true,
      contactId: "c-1",
    });

    expect(recorded.inserted).toBe(true);
    expect(rpcs).toHaveLength(1);
    expect(rpcs[0]!.name).toBe("record_whatsapp_inbound");
    const args = rpcs[0]!.args;
    expect(Object.keys(args).sort()).toEqual(
      [
        "p_body",
        "p_contact_id",
        "p_contact_resolved",
        "p_kind",
        "p_media",
        "p_phone",
        "p_preview",
        "p_profile_name",
        "p_provider_id",
        "p_reply_to_provider_id",
        "p_sent_at",
      ].sort(),
    );
    expect(Object.values(args).some((v) => v === undefined)).toBe(false);
    expect(args).toMatchObject({
      p_phone: "+34600112233",
      p_provider_id: "wamid.IMG",
      p_kind: "image",
      p_body: "mi cita",
      p_profile_name: "Ana",
      p_contact_id: "c-1",
      p_contact_resolved: true,
      p_reply_to_provider_id: null,
      p_sent_at: "2026-12-07T09:00:00.000Z",
      p_preview: "Foto: mi cita",
    });
  });

  test("a file is recorded as waiting to be copied, with Meta's id and nothing of its address", async () => {
    const { db, rpcs } = setup();
    const message = readInboundMessage({
      id: "wamid.DOC",
      from: "34600112233",
      type: "document",
      document: {
        id: "777",
        mime_type: "application/pdf",
        filename: "analitica.pdf",
        sha256: "abcdefabcdefabcdefabcdef",
      },
    })!;
    await recordInboundMessage(db, message, NOT_READ);
    expect(rpcs[0]!.args.p_media).toEqual({
      path: null,
      mime: "application/pdf",
      size: null,
      sha256: "abcdefabcdefabcdefabcdef",
      filename: "analitica.pdf",
      metaMediaId: "777",
      state: "pending",
    });
  });

  test("a text has no media", async () => {
    const { db, rpcs } = setup();
    await recordInboundMessage(
      db,
      readInboundMessage(text("wamid.T", "34600112233", "Hola"))!,
      NOT_READ,
    );
    expect(rpcs[0]!.args.p_media).toBeNull();
  });

  test("a database error, and an answer that is no recorded message, are thrown for the caller to log", async () => {
    const message = readInboundMessage(text("wamid.X", "34600112233", "Hola"))!;
    const failing = fakeInboxDb(
      { whatsapp_conversations: [], whatsapp_messages: [] },
      { failRpc: true },
    );
    await expect(
      recordInboundMessage(failing.db, message, NOT_READ),
    ).rejects.toThrow("boom");

    const odd = {
      rpc: async () => ({ data: false, error: null }),
    } as unknown as Parameters<typeof recordInboundMessage>[0];
    await expect(recordInboundMessage(odd, message, NOT_READ)).rejects.toThrow(
      /no recorded message/,
    );
  });
});

describe("recording the messages of a payload", () => {
  test("a message is stored and moves the conversation: unread, unanswered, window, list line, profile name", async () => {
    const { tables, db } = setup();
    const summary = await recordInboundPayload(db, [
      value(
        [
          text(
            "wamid.1",
            "34600112233",
            "¿A qué hora es mi cita?",
            "2026-12-07T09:00:00.000Z",
          ),
        ],
        [{ wa_id: "34600112233", profile: { name: "Ana Pérez" } }],
      ),
    ]);

    expect(summary).toEqual({
      stored: 1,
      repeated: 0,
      unreadable: 0,
      failed: 0,
      mediaMessageIds: [],
      // The one message of a new number: a text, so it may earn the welcome
      // (`welcome.ts` decides the rest, after the answer).
      welcomeCandidates: [
        {
          conversationId: tables.whatsapp_conversations[0]!.id as string,
          messageId: tables.whatsapp_messages[0]!.id as string,
          phone: "+34600112233",
          contactId: null,
          kind: "text",
          body: "¿A qué hora es mi cita?",
        },
      ],
    });
    expect(tables.whatsapp_conversations).toHaveLength(1);
    expect(tables.whatsapp_conversations[0]).toMatchObject({
      phone: "+34600112233",
      profile_name: "Ana Pérez",
      status: "open",
      unread_count: 1,
      unanswered_since: "2026-12-07T09:00:00.000Z",
      last_inbound_at: "2026-12-07T09:00:00.000Z",
      last_message_preview: "¿A qué hora es mi cita?",
      last_message_direction: "in",
    });
    expect(tables.whatsapp_messages[0]).toMatchObject({
      direction: "in",
      author: "client",
      kind: "text",
      status: "received",
      provider_id: "wamid.1",
    });
  });

  test("a message Meta delivers twice counts once", async () => {
    const { tables, db } = setup();
    const payload = [
      value([text("wamid.1", "34600112233", "Hola", "2026-12-07T09:00:00Z")]),
    ];
    const first = await recordInboundPayload(db, payload);
    const second = await recordInboundPayload(db, payload);

    expect(first.stored).toBe(1);
    expect(second).toMatchObject({ stored: 0, repeated: 1, failed: 0 });
    expect(tables.whatsapp_messages).toHaveLength(1);
    expect(tables.whatsapp_conversations[0]!.unread_count).toBe(1);
  });

  test("two messages in one payload keep their order and the first unanswered moment", async () => {
    const { tables, db } = setup();
    await recordInboundPayload(db, [
      value([
        text("wamid.1", "34600112233", "Hola", "2026-12-07T09:00:00Z"),
        text("wamid.2", "34600112233", "¿Estáis?", "2026-12-07T09:01:00Z"),
      ]),
    ]);
    expect(tables.whatsapp_conversations[0]).toMatchObject({
      unread_count: 2,
      unanswered_since: "2026-12-07T09:00:00.000Z",
      last_inbound_at: "2026-12-07T09:01:00.000Z",
      last_message_preview: "¿Estáis?",
    });
  });

  test("a message that arrives late never shortens the window nor puts an older line on the list", async () => {
    const { tables, db } = setup();
    await recordInboundPayload(db, [
      value([
        text("wamid.2", "34600112233", "Segundo", "2026-12-07T09:05:00Z"),
      ]),
    ]);
    await recordInboundPayload(db, [
      value([
        text("wamid.1", "34600112233", "Primero", "2026-12-07T09:00:00Z"),
      ]),
    ]);
    expect(tables.whatsapp_conversations[0]).toMatchObject({
      unread_count: 2,
      last_inbound_at: "2026-12-07T09:05:00.000Z",
      last_message_preview: "Segundo",
      unanswered_since: "2026-12-07T09:00:00.000Z",
    });
  });

  test("a STOP is stored like any message: the opt-out is the webhook's, the thread shows it", async () => {
    const { tables, db } = setup();
    const summary = await recordInboundPayload(db, [
      value([text("wamid.S", "34600112233", "STOP")]),
    ]);
    expect(summary.stored).toBe(1);
    expect(tables.whatsapp_messages[0]).toMatchObject({
      kind: "text",
      body: "STOP",
    });
  });

  test("the conversation is linked to the contact that owns the number", async () => {
    const { tables, db } = setup([
      { id: "c-1", phone: "600 11 22 33" },
      { id: "c-2", phone: "611000111" },
    ]);
    await recordInboundPayload(db, [
      value([text("wamid.1", "34600112233", "Hola")]),
    ]);
    expect(tables.whatsapp_conversations[0]!.contact_id).toBe("c-1");
  });

  test("two contacts with the number, or none, leave it unlinked", async () => {
    const two = setup([
      { id: "a", phone: "600112233" },
      { id: "b", phone: "+34600112233" },
    ]);
    await recordInboundPayload(two.db, [
      value([text("wamid.1", "34600112233", "Hola")]),
    ]);
    expect(two.tables.whatsapp_conversations[0]!.contact_id).toBeNull();

    const none = setup([{ id: "a", phone: "611000111" }]);
    await recordInboundPayload(none.db, [
      value([text("wamid.1", "34600112233", "Hola")]),
    ]);
    expect(none.tables.whatsapp_conversations[0]!.contact_id).toBeNull();
  });

  test("a contact that cannot be read costs the link and not the message", async () => {
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const tables = {
      whatsapp_conversations: [] as Row[],
      whatsapp_messages: [] as Row[],
      contacts: [{ id: "c-1", phone: "600112233" }] as Row[],
    };
    const { db } = fakeInboxDb(tables, {
      now: NOW,
      fail: ({ table }) => table === "contacts",
    });
    const summary = await recordInboundPayload(db, [
      value([text("wamid.1", "34600112233", "Hola")]),
    ]);
    quiet.mockRestore();
    expect(summary.stored).toBe(1);
    expect(tables.whatsapp_conversations[0]!.contact_id).toBeNull();
  });

  describe("a link is kept in step with the contacts", () => {
    const A = { id: "c-1", phone: "600112233" };

    /** One message from her number, through a database whose contacts are `tables.contacts`. */
    async function arrives(
      tables: ReturnType<typeof tablesWith>,
      id: string,
      failContacts = false,
    ) {
      const { db, rpcs } = fakeInboxDb(tables, {
        now: NOW,
        ...(failContacts ? { fail: ({ table }) => table === "contacts" } : {}),
      });
      const quiet = spyOn(console, "error").mockImplementation(() => {});
      await recordInboundPayload(db, [
        value([text(id, "34600112233", "Hola")]),
      ]);
      quiet.mockRestore();
      return rpcs[0]!.args;
    }

    const tablesWith = (...contacts: Row[]) => ({
      whatsapp_conversations: [] as Row[],
      whatsapp_messages: [] as Row[],
      contacts,
    });

    test("a client who changed her number is unlinked: no contact has it now", async () => {
      const tables = tablesWith({ ...A });
      await arrives(tables, "wamid.1");
      expect(tables.whatsapp_conversations[0]!.contact_id).toBe("c-1");

      tables.contacts[0] = { id: "c-1", phone: "699000111" };
      const args = await arrives(tables, "wamid.2");
      expect(args).toMatchObject({
        p_contact_id: null,
        p_contact_resolved: true,
      });
      expect(tables.whatsapp_conversations[0]!.contact_id).toBeNull();
    });

    test("a number that two contacts have by now is unlinked too: guessing would show one client the name of another", async () => {
      const tables = tablesWith({ ...A });
      await arrives(tables, "wamid.1");
      tables.contacts.push({ id: "c-2", phone: "+34600112233" });
      await arrives(tables, "wamid.2");
      expect(tables.whatsapp_conversations[0]!.contact_id).toBeNull();
    });

    test("a number that is another contact's now links to that one", async () => {
      const tables = tablesWith({ ...A });
      await arrives(tables, "wamid.1");
      tables.contacts[0] = { id: "c-1", phone: "699000111" };
      tables.contacts.push({ id: "c-2", phone: "34600112233" });
      await arrives(tables, "wamid.2");
      expect(tables.whatsapp_conversations[0]!.contact_id).toBe("c-2");
    });

    test("contacts that could not be read change nothing: the link stays and the call says it did not look", async () => {
      const tables = tablesWith({ ...A });
      await arrives(tables, "wamid.1");
      const args = await arrives(tables, "wamid.2", true);
      expect(args).toMatchObject({
        p_contact_id: null,
        p_contact_resolved: false,
      });
      expect(tables.whatsapp_conversations[0]!.contact_id).toBe("c-1");
    });
  });

  test("the contacts are not read when nothing is to be filed", async () => {
    const { log, db } = setup();
    await recordInboundPayload(db, [
      value([]),
      { statuses: [{ id: "x", status: "read" }] },
      null,
      "nonsense",
    ]);
    expect(log).toHaveLength(0);
  });

  test("a message without a number or an id is counted, not stored, and the others still go in", async () => {
    const { tables, db } = setup();
    const summary = await recordInboundPayload(db, [
      value([
        { id: "wamid.NONUM", type: "text", text: { body: "¿Hola?" } },
        { from: "34600112233", type: "text", text: { body: "sin id" } },
        text("wamid.OK", "34600112233", "Este sí"),
      ]),
    ]);
    expect(summary).toMatchObject({ stored: 1, unreadable: 2, failed: 0 });
    expect(tables.whatsapp_messages.map((m) => m.provider_id)).toEqual([
      "wamid.OK",
    ]);
  });

  test("a message the database refuses costs only itself, is logged by its id and never by its words", async () => {
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const tables = {
      whatsapp_conversations: [] as Row[],
      whatsapp_messages: [] as Row[],
    };
    const real = fakeInboxDb(tables, { now: NOW });
    let calls = 0;
    const flaky = {
      rpc: async (name: string, args: Row) => {
        calls += 1;
        if (calls === 1) return { data: null, error: { message: "boom" } };
        return (real.db as unknown as { rpc: typeof real.db.rpc }).rpc(
          name,
          args,
        );
      },
      from: real.db.from.bind(real.db),
    } as unknown as Parameters<typeof recordInboundPayload>[0];

    const summary = await recordInboundPayload(flaky, [
      value([
        text("wamid.A", "34600112233", "mi secreto de salud"),
        text("wamid.B", "34600112233", "segundo"),
      ]),
    ]);
    const logged = JSON.stringify(quiet.mock.calls);
    quiet.mockRestore();
    expect(summary).toMatchObject({ stored: 1, failed: 1 });
    expect(logged).toContain("wamid.A");
    expect(logged).not.toContain("secreto");
  });

  test("only a message that went in NOW with a file is handed on to be copied", async () => {
    const { db } = setup();
    const image = {
      id: "wamid.IMG",
      from: "34600112233",
      type: "image",
      image: { id: "5551", mime_type: "image/jpeg" },
    };
    const first = await recordInboundPayload(db, [
      value([image, text("wamid.T", "34600112233", "texto")]),
    ]);
    expect(first.mediaMessageIds).toHaveLength(1);
    const again = await recordInboundPayload(db, [value([image])]);
    expect(again.mediaMessageIds).toEqual([]);
  });

  test("several changes of one payload are all read", async () => {
    const { tables, db } = setup();
    const summary = await recordInboundPayload(db, [
      value([text("wamid.1", "34600112233", "uno")]),
      value([text("wamid.2", "34611000111", "dos")]),
    ]);
    expect(summary.stored).toBe(2);
    expect(tables.whatsapp_conversations).toHaveLength(2);
  });

  test("a number that says BAJA or STOP anywhere in the payload, typed or pressed, earns no welcome; another number in it still does", async () => {
    const { tables, db } = setup();
    const summary = await recordInboundPayload(db, [
      // «Hola» first, «BAJA» after it: the candidate's own text is no STOP.
      value([
        text("wamid.1", "34600112233", "Hola"),
        text("wamid.2", "34600112233", "BAJA"),
      ]),
      // The STOP pressed on a template's button, in another change.
      value([text("wamid.3", "34622000000", "Buenas")]),
      value([
        {
          id: "wamid.4",
          from: "34622000000",
          type: "button",
          button: { text: "No, gracias", payload: "STOP" },
        },
      ]),
      value([text("wamid.5", "34611000111", "Quería pedir cita")]),
    ]);
    // Every message is stored all the same: the thread shows the BAJA.
    expect(summary.stored).toBe(5);
    expect(summary.welcomeCandidates.map((c) => c.phone)).toEqual([
      "+34611000111",
    ]);
    expect(tables.whatsapp_messages).toHaveLength(5);
  });
});

describe("the delivery state of what the dashboard sent", () => {
  const PRECEDING: Record<string, string[]> = {
    delivered: ["sent"],
    read: ["sent", "delivered"],
    failed: ["sent", "delivered", "read"],
  };

  function sentMessage(status: string) {
    const tables = {
      whatsapp_conversations: [] as Row[],
      whatsapp_messages: [
        {
          id: uuid(1),
          conversation_id: uuid(2),
          direction: "out",
          author: "team",
          kind: "text",
          status,
          provider_id: "wamid.OUT",
          error: null,
        },
      ] as Row[],
    };
    return { tables, ...fakeInboxDb(tables, { now: NOW }) };
  }

  const advance = (
    db: Parameters<typeof recordInboxStatus>[0],
    next: string,
    error = "",
    id = "wamid.OUT",
  ) => recordInboxStatus(db, id, { next, from: PRECEDING[next]!, error });

  test("sent moves to delivered, then read", async () => {
    const { tables, db } = sentMessage("sent");
    expect(await advance(db, "delivered")).toBe(true);
    expect(tables.whatsapp_messages[0]!.status).toBe("delivered");
    expect(await advance(db, "read")).toBe(true);
    expect(tables.whatsapp_messages[0]!.status).toBe("read");
  });

  test("never backwards: a delivered that arrives after the read changes nothing", async () => {
    const { tables, db } = sentMessage("read");
    expect(await advance(db, "delivered")).toBe(false);
    expect(tables.whatsapp_messages[0]!.status).toBe("read");
  });

  test("a read can overtake its delivered", async () => {
    const { tables, db } = sentMessage("sent");
    expect(await advance(db, "read")).toBe(true);
    expect(tables.whatsapp_messages[0]!.status).toBe("read");
  });

  test("a failure is written with its reason, cut short, after any state", async () => {
    const { tables, db } = sentMessage("delivered");
    expect(await advance(db, "failed", `131026: ${"x".repeat(400)}`)).toBe(
      true,
    );
    const row = tables.whatsapp_messages[0]!;
    expect(row.status).toBe("failed");
    expect(String(row.error).startsWith("131026: x")).toBe(true);
    expect(Array.from(String(row.error)).length).toBeLessThanOrEqual(300);
  });

  test("an empty reason still says something", async () => {
    const { tables, db } = sentMessage("sent");
    await advance(db, "failed", "   ");
    expect(tables.whatsapp_messages[0]!.error).toBe("WhatsApp error");
  });

  test("a delivery state does not write an error", async () => {
    const { tables, db } = sentMessage("sent");
    await advance(db, "delivered", "ignored");
    expect(tables.whatsapp_messages[0]!.error).toBeNull();
  });

  test("an id that is not the inbox's moves nothing and says so, for the next place to try", async () => {
    const { tables, db } = sentMessage("sent");
    expect(await advance(db, "read", "", "wamid.CAMPAIGN")).toBe(false);
    expect(tables.whatsapp_messages[0]!.status).toBe("sent");
  });

  test("a database error is thrown for the caller to log", async () => {
    const tables = {
      whatsapp_conversations: [] as Row[],
      whatsapp_messages: [] as Row[],
    };
    const { db } = fakeInboxDb(tables, { fail: () => true });
    await expect(advance(db, "read")).rejects.toThrow("boom");
  });
});

describe("a block that waits has a deadline", () => {
  test("it answers what the work answered", async () => {
    expect(await withinDeadline(Promise.resolve(7), 1_000, "x")).toBe(7);
  });

  test("it throws when the work is slower, and does not wait for it", async () => {
    const never = new Promise<number>(() => {});
    const started = Date.now();
    await expect(withinDeadline(never, 20, "inbox")).rejects.toThrow(
      /inbox: no answer in 20 ms/,
    );
    expect(Date.now() - started).toBeLessThan(500);
  });

  test("the work's own error comes through, and a loser's later error is not unhandled", async () => {
    await expect(
      withinDeadline(Promise.reject(new Error("db down")), 1_000, "x"),
    ).rejects.toThrow("db down");

    const late = new Promise<number>((_, reject) =>
      setTimeout(() => reject(new Error("too late")), 40),
    );
    await expect(withinDeadline(late, 5, "x")).rejects.toThrow(/no answer/);
    await new Promise((resolve) => setTimeout(resolve, 80));
  });
});
