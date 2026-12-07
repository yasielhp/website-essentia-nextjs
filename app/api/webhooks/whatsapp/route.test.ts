import crypto from "node:crypto";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";
import { NextRequest } from "next/server";
import { argsOf, chainDb, has, type Step } from "@/lib/campaigns/fake-db";

/**
 * The real WhatsApp webhook, signed as Meta signs it, with the database, the
 * storage and Meta's own server replaced. What matters here: a STOP is
 * remembered by NUMBER even when no contact matches it, and no failure of that
 * write (the table may not exist yet) costs the rest of the payload or turns
 * into a non-200; and the inbox (what clients write, the copy of their files,
 * the states of what the dashboard answers) is stored in a block of its own
 * that can cost none of the rest.
 */

const SECRET = "test-app-secret";
let suppressionError: string | null = null;
let contacts: unknown[] = [];
let log: { table: string; chain: Step[] }[] = [];
/** What `record_campaign_event` answers: not one of a campaign's, by default. */
let rpcAnswer: { data: unknown; error: { message: string } | null };
let rpcCalls: { name: string; args: Record<string, unknown> }[] = [];
let bookingEventsError: string | null = null;
let contactsReadError: string | null = null;

// The inbox. `record_whatsapp_inbound` is answered by NAME (the campaigns'
// `record_campaign_event` keeps its own answer above), and its calls are kept
// apart so the campaign tests' view of `rpcCalls` is what it always was.
const INBOX_CONVERSATION = "00000000-0000-4000-8000-0000000000c1";
type RpcAnswer = { data: unknown; error: { message: string } | null };
type InboxRpc = (
  args: Record<string, unknown>,
) => RpcAnswer | Promise<RpcAnswer>;
const stored: InboxRpc = (args) => ({
  data: [
    {
      conversation_id: INBOX_CONVERSATION,
      message_id: `msg-of-${String(args.p_provider_id)}`,
      inserted: true,
    },
  ],
  error: null,
});
let inboxRpc: InboxRpc = stored;
let inboxCalls: Record<string, unknown>[] = [];
/** The `whatsapp_messages` row a read finds (the file's copy reads its message). */
let inboxMessageRow: unknown = null;
/** Whether an update of a state matches one of the inbox's messages. */
let inboxStatusMatches = false;
let inboxStatusError: string | null = null;
let storageUploads: { bucket: string; path: string; contentType?: string }[] =
  [];
/** What `app_settings` holds for the inbox's automatic welcome: null is never saved (off). */
let welcomeRow: unknown = null;

const real = { admin: { ...(await import("@/lib/insforge-admin")) } };
let POST: typeof import("./route").POST;

beforeAll(async () => {
  process.env.WHATSAPP_APP_SECRET = SECRET;
  mock.module("@/lib/insforge-admin", () => ({
    getAdminClient: () => {
      const made = chainDb(async (table, chain) => {
        if (table === "whatsapp_suppressed_phones") {
          return suppressionError
            ? { data: null, error: { message: suppressionError } }
            : { data: null, error: null };
        }
        if (table === "contacts" && !has(chain, "update")) {
          if (contactsReadError) {
            return { data: null, error: { message: contactsReadError } };
          }
          // The whole table: `chainDb` cuts it to the range, at most a thousand
          // rows a request, as the real database does.
          return { data: contacts, error: null };
        }
        if (table === "app_settings") {
          return { data: welcomeRow, error: null };
        }
        if (table === "booking_events" && bookingEventsError) {
          return { data: null, error: { message: bookingEventsError } };
        }
        if (table === "whatsapp_messages") {
          if (!has(chain, "update"))
            return { data: inboxMessageRow, error: null };
          if (inboxStatusError) {
            return { data: null, error: { message: inboxStatusError } };
          }
          const patch = argsOf(chain, "update")?.[0] as Record<string, unknown>;
          // A state update says which states it follows; the copy of a file
          // writes the `media` column and always lands.
          return {
            data: "media" in patch || inboxStatusMatches ? [{ id: "m-1" }] : [],
            error: null,
          };
        }
        return { data: [], error: null };
      });
      // Share one log across the calls the handler makes.
      return {
        database: {
          from: (table: string) => {
            const builder = made.db.from(table);
            log = made.log;
            return builder;
          },
          rpc: async (name: string, args: Record<string, unknown>) => {
            if (name === "record_whatsapp_inbound") {
              inboxCalls.push(args);
              return inboxRpc(args);
            }
            rpcCalls.push({ name, args });
            return rpcAnswer;
          },
        },
        storage: {
          from: (bucket: string) => ({
            upload: async (
              path: string,
              _body: Blob,
              options?: { contentType?: string },
            ) => {
              storageUploads.push({
                bucket,
                path,
                contentType: options?.contentType,
              });
              return { data: { path }, error: null };
            },
          }),
        },
      };
    },
  }));
  ({ POST } = await import("./route"));
});

afterAll(() => {
  mock.module("@/lib/insforge-admin", () => real.admin);
});

beforeEach(() => {
  suppressionError = null;
  contacts = [];
  log = [];
  rpcAnswer = { data: false, error: null };
  rpcCalls = [];
  bookingEventsError = null;
  contactsReadError = null;
  inboxRpc = stored;
  inboxCalls = [];
  inboxMessageRow = null;
  inboxStatusMatches = false;
  inboxStatusError = null;
  storageUploads = [];
  welcomeRow = null;
});

function signed(body: unknown): NextRequest {
  const raw = JSON.stringify(body);
  const signature = crypto
    .createHmac("sha256", SECRET)
    .update(raw, "utf8")
    .digest("hex");
  return new NextRequest("https://app.example.test/api/webhooks/whatsapp", {
    method: "POST",
    body: raw,
    headers: { "x-hub-signature-256": `sha256=${signature}` },
  });
}

const inbound = (from: string, body: string) => ({
  entry: [
    {
      changes: [
        {
          field: "messages",
          value: { messages: [{ from, type: "text", text: { body } }] },
        },
      ],
    },
  ],
});

/** An inbound message of any type, as Meta delivers it. */
const inboundMessage = (message: Record<string, unknown>) => ({
  entry: [{ changes: [{ field: "messages", value: { messages: [message] } }] }],
});

const optOutUpdates = () =>
  log.filter(
    (q) =>
      q.table === "contacts" &&
      "whatsapp_opted_out_at" in
        ((argsOf(q.chain, "update")?.[0] as object | undefined) ?? {}),
  );

const suppressionWrites = () =>
  log.filter((q) => q.table === "whatsapp_suppressed_phones");

describe("STOP and the phone list", () => {
  test("a STOP from a number no contact has is still remembered", async () => {
    contacts = [];
    const res = await POST(signed(inbound("34600112233", "STOP")));
    expect(res.status).toBe(200);
    const writes = suppressionWrites();
    expect(writes).toHaveLength(1);
    expect(argsOf(writes[0]!.chain, "upsert")?.[0]).toEqual([
      { phone: "+34600112233", reason: "stop" },
    ]);
  });

  test("a nine-digit international number (Andorra) is not given the Spanish prefix, in the list or in the match", async () => {
    contacts = [
      { id: "c-ad", phone: "+376 312 345" },
      // A Spanish contact whose number is NOT the sender's.
      { id: "c-es", phone: "376312345" },
    ];
    const res = await POST(signed(inbound("376312345", "STOP")));
    expect(res.status).toBe(200);
    expect(argsOf(suppressionWrites()[0]!.chain, "upsert")?.[0]).toEqual([
      { phone: "+376312345", reason: "stop" },
    ]);
    const updates = optOutUpdates();
    expect(updates).toHaveLength(1);
    expect(argsOf(updates[0]!.chain, "in")).toEqual(["id", ["c-ad"]]);
  });

  test("BAJA does the same, with the spaces and the accent people type", async () => {
    await POST(signed(inbound("34600112233", " Baja. ")));
    expect(suppressionWrites()).toHaveLength(1);
  });

  test("a message that is not a STOP writes nothing", async () => {
    await POST(signed(inbound("34600112233", "Hola, ¿a qué hora es mi cita?")));
    await POST(signed(inbound("34600112233", "cancelar")));
    expect(suppressionWrites()).toHaveLength(0);
  });

  test("a database error (the table does not exist yet) is logged, answers 200 and does not stop the contacts' opt-out", async () => {
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    suppressionError = 'relation "whatsapp_suppressed_phones" does not exist';
    contacts = [{ id: "c-1", phone: "600 11 22 33" }];
    const res = await POST(signed(inbound("34600112233", "STOP")));
    expect(res.status).toBe(200);
    expect(quiet).toHaveBeenCalled();
    quiet.mockRestore();
    // The matching contact was still found and unsubscribed.
    const updates = log.filter(
      (q) => q.table === "contacts" && has(q.chain, "update"),
    );
    expect(
      updates.some(
        (q) =>
          "whatsapp_opted_out_at" in
          ((argsOf(q.chain, "update")?.[0] as object) ?? {}),
      ),
    ).toBe(true);
  });

  test("the number is written before the contacts are read, so a failed read cannot lose it", async () => {
    await POST(signed(inbound("34600112233", "STOP")));
    const tables = log.map((q) => q.table);
    expect(tables.indexOf("whatsapp_suppressed_phones")).toBeLessThan(
      tables.indexOf("contacts"),
    );
  });

  test("an unsigned request is refused and writes nothing", async () => {
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const res = await POST(
      new NextRequest("https://app.example.test/api/webhooks/whatsapp", {
        method: "POST",
        body: JSON.stringify(inbound("34600112233", "STOP")),
      }),
    );
    quiet.mockRestore();
    expect(res.status).toBe(403);
    expect(suppressionWrites()).toHaveLength(0);
  });
});

describe("a STOP that is pressed, not typed", () => {
  const pressed: [string, Record<string, unknown>][] = [
    [
      "a template's quick-reply button (its label)",
      { type: "button", button: { text: "BAJA", payload: "optout" } },
    ],
    [
      "a template's quick-reply button (its payload)",
      { type: "button", button: { text: "No, gracias", payload: "STOP" } },
    ],
    [
      "an interactive reply button",
      {
        type: "interactive",
        interactive: {
          type: "button_reply",
          button_reply: { id: "1", title: "Stop" },
        },
      },
    ],
    [
      "an interactive list row",
      {
        type: "interactive",
        interactive: {
          type: "list_reply",
          list_reply: { id: "r-1", title: "Baja" },
        },
      },
    ],
  ];

  for (const [name, message] of pressed) {
    test(`${name} suppresses the number and opts the contact out`, async () => {
      contacts = [{ id: "c-1", phone: "600 11 22 33" }];
      const res = await POST(
        signed(inboundMessage({ from: "34600112233", ...message })),
      );
      expect(res.status).toBe(200);
      const writes = suppressionWrites();
      expect(writes).toHaveLength(1);
      expect(argsOf(writes[0]!.chain, "upsert")?.[0]).toEqual([
        { phone: "+34600112233", reason: "stop" },
      ]);
      const updates = optOutUpdates();
      expect(updates).toHaveLength(1);
      expect(argsOf(updates[0]!.chain, "in")).toEqual(["id", ["c-1"]]);
    });
  }

  test("a button that says something else is not a STOP", async () => {
    contacts = [{ id: "c-1", phone: "600 11 22 33" }];
    for (const message of [
      { type: "button", button: { text: "Cancelar", payload: "cancelar" } },
      { type: "button", button: { text: "Darme de baja", payload: "x" } },
      {
        type: "interactive",
        interactive: { button_reply: { id: "1", title: "Confirmar" } },
      },
    ]) {
      await POST(signed(inboundMessage({ from: "34600112233", ...message })));
    }
    expect(suppressionWrites()).toHaveLength(0);
    expect(optOutUpdates()).toHaveLength(0);
  });

  test("a pressed button still proves the number has WhatsApp: the unreachable mark is cleared", async () => {
    contacts = [{ id: "c-1", phone: "600 11 22 33" }];
    await POST(
      signed(
        inboundMessage({
          from: "34600112233",
          type: "button",
          button: { text: "Confirmar", payload: "ok" },
        }),
      ),
    );
    const cleared = log.filter(
      (q) =>
        q.table === "contacts" &&
        "whatsapp_unreachable_at" in
          ((argsOf(q.chain, "update")?.[0] as object | undefined) ?? {}),
    );
    expect(cleared).toHaveLength(1);
    expect(argsOf(cleared[0]!.chain, "update")?.[0]).toEqual({
      whatsapp_unreachable_at: null,
    });
  });
});

describe("the signature check", () => {
  const withSignature = (signature: string) =>
    new NextRequest("https://app.example.test/api/webhooks/whatsapp", {
      method: "POST",
      body: JSON.stringify(inbound("34600112233", "STOP")),
      headers: { "x-hub-signature-256": signature },
    });

  test("a signature of the right length in characters but not in bytes is a 403, not a crash", async () => {
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    // 64 characters, as a real digest has, but each one is two bytes in
    // UTF-8: `timingSafeEqual` throws on buffers of different sizes.
    // Latin-1 is what a header can carry.
    const res = await POST(withSignature(`sha256=${"\u00e9".repeat(64)}`));
    quiet.mockRestore();
    expect(res.status).toBe(403);
    expect(suppressionWrites()).toHaveLength(0);
  });

  test("a wrong signature of the right size is a 403", async () => {
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const res = await POST(withSignature(`sha256=${"0".repeat(64)}`));
    quiet.mockRestore();
    expect(res.status).toBe(403);
    expect(suppressionWrites()).toHaveLength(0);
  });
});

/** A payload of message states, as Meta delivers them. */
const states = (
  ...statuses: { id: string; status: string; timestamp?: string }[]
) => ({
  entry: [{ changes: [{ field: "messages", value: { statuses } }] }],
});

const bookingEventUpdates = () =>
  log.filter((q) => q.table === "booking_events" && has(q.chain, "update"));

// 2099-03-01T10:00:00Z and one minute later, in Meta's seconds.
const T_DELIVERED = "4076042400";
const T_READ = "4076042460";
const AT_READ = "2099-03-01T10:01:00.000Z";
const AT_DELIVERED = "2099-03-01T10:00:00.000Z";

describe("message states", () => {
  test("a state moves the booking's notice on, and nothing is logged", async () => {
    const loud = spyOn(console, "error").mockImplementation(() => {});
    const res = await POST(
      signed(
        states({ id: "wamid.1", status: "delivered", timestamp: T_DELIVERED }),
      ),
    );
    const logged = loud.mock.calls.length;
    loud.mockRestore();
    expect(res.status).toBe(200);
    expect(logged).toBe(0);
    expect(rpcCalls.map((c) => c.args.p_event)).toEqual(["delivered"]);
    const updates = bookingEventUpdates();
    expect(updates).toHaveLength(1);
    expect(argsOf(updates[0]!.chain, "update")?.[0]).toEqual({
      status: "delivered",
      delivered_at: AT_DELIVERED,
    });
    expect(argsOf(updates[0]!.chain, "in")).toEqual(["status", ["sent"]]);
  });

  test("a state that belonged to a campaign does not touch the booking history", async () => {
    rpcAnswer = { data: true, error: null };
    await POST(signed(states({ id: "wamid.1", status: "read" })));
    expect(bookingEventUpdates()).toHaveLength(0);
  });

  test("a state the database refused is logged, not swallowed, and Meta is still answered 200", async () => {
    const loud = spyOn(console, "error").mockImplementation(() => {});
    bookingEventsError = "connection refused";
    const res = await POST(signed(states({ id: "wamid.1", status: "failed" })));
    const lines = loud.mock.calls.map((call) => String(call[0]));
    loud.mockRestore();
    expect(res.status).toBe(200);
    expect(lines.some((line) => line.includes("could not record status"))).toBe(
      true,
    );
  });

  test("one refused state does not cost the others of the payload", async () => {
    const loud = spyOn(console, "error").mockImplementation(() => {});
    bookingEventsError = "connection refused";
    const res = await POST(
      signed(
        states(
          { id: "wamid.1", status: "delivered" },
          { id: "wamid.2", status: "delivered" },
          { id: "wamid.3", status: "failed" },
        ),
      ),
    );
    const logged = loud.mock.calls.length;
    loud.mockRestore();
    expect(res.status).toBe(200);
    // Each one was attempted and each failure has its own line.
    expect(bookingEventUpdates()).toHaveLength(3);
    expect(logged).toBe(3);
  });

  test("a campaign receipt the database refused is logged and the booking history is still tried", async () => {
    const loud = spyOn(console, "error").mockImplementation(() => {});
    rpcAnswer = { data: null, error: { message: "connection refused" } };
    const res = await POST(
      signed(states({ id: "wamid.1", status: "delivered" })),
    );
    const logged = loud.mock.calls.length;
    loud.mockRestore();
    expect(res.status).toBe(200);
    expect(logged).toBe(1);
    expect(bookingEventUpdates()).toHaveLength(1);
  });
});

describe("a read and the hour of delivery", () => {
  test("a read does not rewrite a delivery already stamped: it only fills an empty one", async () => {
    const res = await POST(
      signed(states({ id: "wamid.1", status: "read", timestamp: T_READ })),
    );
    expect(res.status).toBe(200);
    const updates = bookingEventUpdates();
    expect(updates).toHaveLength(2);

    // First the hour of delivery, and only where there is none.
    const [fill, move] = updates;
    expect(argsOf(fill!.chain, "update")?.[0]).toEqual({
      delivered_at: AT_READ,
    });
    expect(argsOf(fill!.chain, "is")).toEqual(["delivered_at", null]);
    expect(argsOf(fill!.chain, "eq")).toEqual(["provider_id", "wamid.1"]);
    expect(argsOf(fill!.chain, "in")).toEqual([
      "status",
      ["sent", "delivered"],
    ]);

    // Then the state, which no longer carries `delivered_at` at all.
    expect(argsOf(move!.chain, "update")?.[0]).toEqual({
      status: "read",
      read_at: AT_READ,
    });
    expect(has(move!.chain, "is")).toBe(false);
    expect(argsOf(move!.chain, "in")).toEqual([
      "status",
      ["sent", "delivered"],
    ]);
  });

  test("a delivery and a failure are one write each, as before", async () => {
    await POST(
      signed(
        states(
          { id: "wamid.1", status: "delivered", timestamp: T_DELIVERED },
          { id: "wamid.2", status: "failed", timestamp: T_READ },
        ),
      ),
    );
    const updates = bookingEventUpdates();
    expect(updates).toHaveLength(2);
    expect(updates.some((q) => has(q.chain, "is"))).toBe(false);
  });

  test("an hour of delivery that could not be filled is logged and the read is still recorded", async () => {
    const loud = spyOn(console, "error").mockImplementation(() => {});
    bookingEventsError = "connection refused";
    const res = await POST(
      signed(states({ id: "wamid.1", status: "read", timestamp: T_READ })),
    );
    const logged = loud.mock.calls.length;
    loud.mockRestore();
    expect(res.status).toBe(200);
    expect(bookingEventUpdates()).toHaveLength(2);
    expect(logged).toBe(1);
  });
});

describe("an inbound message with no number", () => {
  // Meta's reference warns that `from` (and `wa_id`) may be left out and the
  // sender named only by `from_user_id`. Nothing here is keyed by that id yet.
  const lines = (spy: { mock: { calls: unknown[][] } }) =>
    spy.mock.calls.map((call) => String(call[0]));

  test("a STOP with no number cannot be applied: 200, nothing written, and a warning that says so", async () => {
    const warned = spyOn(console, "warn").mockImplementation(() => {});
    contacts = [{ id: "c-1", phone: "600 11 22 33" }];
    const res = await POST(
      signed(
        inboundMessage({
          id: "wamid.no-number",
          from_user_id: "ES.1234567890",
          type: "text",
          text: { body: "STOP" },
        }),
      ),
    );
    const said = lines(warned);
    warned.mockRestore();
    expect(res.status).toBe(200);
    expect(suppressionWrites()).toHaveLength(0);
    expect(optOutUpdates()).toHaveLength(0);
    expect(said).toHaveLength(1);
    expect(said[0]).toContain("opt-out");
    expect(said[0]).toContain("wamid.no-number");
    // The identifier of the person is not what the log is for.
    expect(said[0]).not.toContain("ES.1234567890");
  });

  test("any other message with no number is acknowledged and warned about, once per payload", async () => {
    const warned = spyOn(console, "warn").mockImplementation(() => {});
    contacts = [{ id: "c-1", phone: "600 11 22 33" }];
    const res = await POST(
      signed({
        entry: [
          {
            changes: [
              {
                field: "messages",
                value: {
                  messages: [
                    { id: "wamid.a", type: "text", text: { body: "Hola" } },
                    { id: "wamid.b", type: "image", from: null },
                    { id: "wamid.c", type: "text", from: 34600112233 },
                    { id: "wamid.d", type: "text", from: "" },
                  ],
                },
              },
            ],
          },
        ],
      }),
    );
    const said = lines(warned);
    warned.mockRestore();
    expect(res.status).toBe(200);
    expect(said).toHaveLength(1);
    expect(said[0]).not.toContain("opt-out");
    // Nobody was looked up, so nobody's unreachable mark was cleared.
    expect(log).toHaveLength(0);
  });

  test("it does not cost the messages that do carry their number", async () => {
    const warned = spyOn(console, "warn").mockImplementation(() => {});
    contacts = [{ id: "c-1", phone: "600 11 22 33" }];
    const res = await POST(
      signed({
        entry: [
          {
            changes: [
              {
                field: "messages",
                value: {
                  messages: [
                    { id: "wamid.a", type: "text", text: { body: "BAJA" } },
                    {
                      id: "wamid.b",
                      from: "34600112233",
                      type: "text",
                      text: { body: "BAJA" },
                    },
                  ],
                },
              },
            ],
          },
        ],
      }),
    );
    warned.mockRestore();
    expect(res.status).toBe(200);
    expect(argsOf(suppressionWrites()[0]!.chain, "upsert")?.[0]).toEqual([
      { phone: "+34600112233", reason: "stop" },
    ]);
    expect(optOutUpdates()).toHaveLength(1);
  });

  test("a payload where every message has its number warns about nothing", async () => {
    const warned = spyOn(console, "warn").mockImplementation(() => {});
    await POST(signed(inbound("34600112233", "Hola")));
    const count = warned.mock.calls.length;
    warned.mockRestore();
    expect(count).toBe(0);
  });
});

describe("more than a thousand contacts", () => {
  // The database answers at most a thousand rows a request. Read in one go,
  // the contact in position 1001 was never seen: her STOP matched nobody.
  const phoneAt = (n: number) => `+346${String(n).padStart(8, "0")}`;
  const crowd = () =>
    Array.from({ length: 2500 }, (_, i) => ({
      id: `c-${i + 1}`,
      phone: phoneAt(i + 1),
    }));
  const contactReads = () =>
    log.filter((q) => q.table === "contacts" && !has(q.chain, "update"));
  const clearedUnreachable = () =>
    log.filter(
      (q) =>
        q.table === "contacts" &&
        "whatsapp_unreachable_at" in
          ((argsOf(q.chain, "update")?.[0] as object | undefined) ?? {}),
    );

  for (const position of [1001, 2500]) {
    test(`a STOP from the contact in position ${position} of 2500 opts her out`, async () => {
      contacts = crowd();
      const res = await POST(
        signed(inbound(phoneAt(position).slice(1), "STOP")),
      );
      expect(res.status).toBe(200);
      const updates = optOutUpdates();
      expect(updates).toHaveLength(1);
      expect(argsOf(updates[0]!.chain, "in")).toEqual([
        "id",
        [`c-${position}`],
      ]);
    });

    test(`a message from the contact in position ${position} of 2500 clears her unreachable mark`, async () => {
      contacts = crowd();
      const res = await POST(
        signed(inbound(phoneAt(position).slice(1), "Hola")),
      );
      expect(res.status).toBe(200);
      const cleared = clearedUnreachable();
      expect(cleared).toHaveLength(1);
      expect(argsOf(cleared[0]!.chain, "in")).toEqual([
        "id",
        [`c-${position}`],
      ]);
    });
  }

  test("each read goes page by page, in a fixed order", async () => {
    contacts = crowd();
    await POST(signed(inbound(phoneAt(2500).slice(1), "Hola")));
    const reads = contactReads();
    expect(reads.map((q) => argsOf(q.chain, "range"))).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
      [2500, 3499],
    ]);
    for (const read of reads) {
      expect(argsOf(read.chain, "order")?.[0]).toBe("id");
    }
  });

  test("a read that fails is logged, opts nobody out on part of the list, and the number is still remembered", async () => {
    const loud = spyOn(console, "error").mockImplementation(() => {});
    contacts = crowd();
    contactsReadError = "connection reset";
    const res = await POST(signed(inbound(phoneAt(2500).slice(1), "STOP")));
    const logged = loud.mock.calls.length;
    loud.mockRestore();
    expect(res.status).toBe(200);
    expect(logged).toBeGreaterThan(0);
    expect(optOutUpdates()).toHaveLength(0);
    expect(suppressionWrites()).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// The inbox: what clients write, the copy of their files, and the states of
// what the dashboard answers. (docs/plans/2026-12-06-whatsapp-inbox-plan.md)
// ---------------------------------------------------------------------------

/** A payload with messages AND states, as Meta batches them. */
const mixed = (messages: unknown[], statuses: unknown[]) => ({
  entry: [{ changes: [{ field: "messages", value: { messages, statuses } }] }],
});

const textMessage = (id: string, from: string, body: string) => ({
  id,
  from,
  type: "text",
  text: { body },
  timestamp: "1796637600",
});

/** `inbound`, but with the message id Meta always sends (the inbox files by it). */
const said = (from: string, body: string, id = "wamid.IN1") =>
  inboundMessage(textMessage(id, from, body));

const inboxWrites = () =>
  log.filter((q) => q.table === "whatsapp_messages" && has(q.chain, "update"));

/** The writes of a copied file: the update that carries `media`. */
const mediaWrites = () =>
  inboxWrites().filter(
    (q) => "media" in ((argsOf(q.chain, "update")?.[0] as object) ?? {}),
  );

describe("the inbox: what clients write", () => {
  test("a message is stored by its number and its provider id, all eleven arguments by name", async () => {
    const res = await POST(
      signed(
        mixed(
          [textMessage("wamid.IN1", "34600112233", "¿Tenéis hueco el lunes?")],
          [],
        ),
      ),
    );
    expect(res.status).toBe(200);
    expect(inboxCalls).toHaveLength(1);
    expect(inboxCalls[0]).toMatchObject({
      p_phone: "+34600112233",
      p_provider_id: "wamid.IN1",
      p_kind: "text",
      p_body: "¿Tenéis hueco el lunes?",
      p_media: null,
      p_contact_id: null,
      p_contact_resolved: true,
      p_preview: "¿Tenéis hueco el lunes?",
    });
    expect(Object.keys(inboxCalls[0]!)).toHaveLength(11);
    expect(Object.values(inboxCalls[0]!).includes(undefined)).toBe(false);
  });

  test("a payload of messages alone, with no states, still reaches the inbox", async () => {
    await POST(signed(said("34600112233", "Hola")));
    expect(inboxCalls).toHaveLength(1);
  });

  test("the conversation is linked to the one contact that owns the number", async () => {
    contacts = [
      { id: "c-1", phone: "600 11 22 33" },
      { id: "c-2", phone: "611000111" },
    ];
    await POST(signed(said("34600112233", "Hola")));
    expect(inboxCalls[0]!.p_contact_id).toBe("c-1");
    expect(inboxCalls[0]!.p_contact_resolved).toBe(true);
  });

  test("two contacts with the number leave it unlinked", async () => {
    contacts = [
      { id: "c-1", phone: "600 11 22 33" },
      { id: "c-2", phone: "+34600112233" },
    ];
    await POST(signed(said("34600112233", "Hola")));
    expect(inboxCalls[0]!.p_contact_id).toBeNull();
    // The contacts were read and two have it: that is an answer, and it
    // unlinks a conversation that had one.
    expect(inboxCalls[0]!.p_contact_resolved).toBe(true);
  });

  test("contacts that cannot be read say they did not look, so a link already there is kept", async () => {
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    contactsReadError = "contacts are down";
    const res = await POST(signed(said("34600112233", "Hola")));
    quiet.mockRestore();
    expect(res.status).toBe(200);
    expect(inboxCalls[0]).toMatchObject({
      p_contact_id: null,
      p_contact_resolved: false,
    });
  });

  test("a message Meta delivers again is recorded once: the second delivery moves nothing and copies no file", async () => {
    const image = {
      id: "wamid.IMG",
      from: "34600112233",
      type: "image",
      image: { id: "5551234", mime_type: "image/jpeg" },
    };
    inboxRpc = () => ({
      data: [
        {
          conversation_id: INBOX_CONVERSATION,
          message_id: "msg-1",
          inserted: false,
        },
      ],
      error: null,
    });
    const res = await POST(signed(inboundMessage(image)));
    expect(res.status).toBe(200);
    // Asked once, answered "already there"; no file is hunted for.
    expect(inboxCalls).toHaveLength(1);
    expect(storageUploads).toEqual([]);
  });

  test("a message with no number is not stored, is warned about as before, and the others of the payload are", async () => {
    const warned = spyOn(console, "warn").mockImplementation(() => {});
    const res = await POST(
      signed(
        mixed(
          [
            { id: "wamid.NONUM", type: "text", text: { body: "¿Hola?" } },
            textMessage("wamid.OK", "34600112233", "Este sí"),
          ],
          [],
        ),
      ),
    );
    const said = warned.mock.calls.length;
    warned.mockRestore();
    expect(res.status).toBe(200);
    expect(inboxCalls.map((c) => c.p_provider_id)).toEqual(["wamid.OK"]);
    expect(said).toBe(1);
  });

  test("a STOP is stored in the thread AND still applied: the number is remembered and the contact opted out", async () => {
    contacts = [{ id: "c-1", phone: "600 11 22 33" }];
    const res = await POST(signed(said("34600112233", "STOP")));
    expect(res.status).toBe(200);
    expect(inboxCalls).toHaveLength(1);
    expect(inboxCalls[0]).toMatchObject({ p_kind: "text", p_body: "STOP" });
    expect(suppressionWrites()).toHaveLength(1);
    const updates = optOutUpdates();
    expect(updates).toHaveLength(1);
    expect(argsOf(updates[0]!.chain, "in")).toEqual(["id", ["c-1"]]);
  });

  test("the opt-outs and the unreachable clearing are already written when the inbox begins: it cannot cost them", async () => {
    contacts = [{ id: "c-1", phone: "600 11 22 33" }];
    const seen: {
      state: { optOuts: number; suppressions: number; cleared: number } | null;
    } = { state: null };
    inboxRpc = (args) => {
      seen.state = {
        optOuts: optOutUpdates().length,
        suppressions: suppressionWrites().length,
        cleared: log.filter(
          (q) =>
            q.table === "contacts" &&
            "whatsapp_unreachable_at" in
              ((argsOf(q.chain, "update")?.[0] as object | undefined) ?? {}),
        ).length,
      };
      return stored(args);
    };
    await POST(signed(said("34600112233", "STOP")));
    expect(seen.state).toEqual({ optOuts: 1, suppressions: 1, cleared: 1 });
  });

  test("and the states come after it: the inbox has been asked before the first one is written", async () => {
    let bookingWritesWhenAsked = -1;
    inboxRpc = (args) => {
      bookingWritesWhenAsked = bookingEventUpdates().length;
      return stored(args);
    };
    await POST(
      signed(
        mixed(
          [textMessage("wamid.IN1", "34600112233", "Hola")],
          [{ id: "wamid.OUT", status: "delivered" }],
        ),
      ),
    );
    expect(bookingWritesWhenAsked).toBe(0);
    expect(bookingEventUpdates()).toHaveLength(1);
  });

  test("an inbox that fails costs neither the opt-out, nor the states of the same payload, nor the 200", async () => {
    const loud = spyOn(console, "error").mockImplementation(() => {});
    contacts = [{ id: "c-1", phone: "600 11 22 33" }];
    inboxRpc = () => {
      throw new Error("the function does not exist yet");
    };
    const res = await POST(
      signed(
        mixed(
          [textMessage("wamid.IN1", "34600112233", "STOP")],
          [{ id: "wamid.OUT", status: "delivered", timestamp: T_DELIVERED }],
        ),
      ),
    );
    const lines = loud.mock.calls.map((call) => String(call[0]));
    loud.mockRestore();
    expect(res.status).toBe(200);
    expect(
      lines.some((line) => line.includes("could not store inbound message")),
    ).toBe(true);
    expect(suppressionWrites()).toHaveLength(1);
    expect(optOutUpdates()).toHaveLength(1);
    // The state after the block was still recorded.
    expect(bookingEventUpdates()).toHaveLength(1);
  });

  test("an inbox that never answers is given up on after its deadline: 200, and the states after it are still written", async () => {
    const loud = spyOn(console, "error").mockImplementation(() => {});
    contacts = [{ id: "c-1", phone: "600 11 22 33" }];
    // The database holds the inbox's call for ever.
    inboxRpc = () => new Promise(() => {});
    // The route's deadline is 20 seconds: a timer that long is shortened to a
    // few milliseconds for this test, and every other timer is left alone.
    const realSetTimeout = globalThis.setTimeout;
    globalThis.setTimeout = ((
      handler: Parameters<typeof setTimeout>[0],
      ms?: number,
      ...args: unknown[]
    ) =>
      realSetTimeout(
        handler,
        (ms ?? 0) >= 10_000 ? 5 : ms,
        ...args,
      )) as typeof setTimeout;
    let res: Response;
    try {
      res = await POST(
        signed(
          mixed(
            [textMessage("wamid.IN1", "34600112233", "STOP")],
            [{ id: "wamid.OUT", status: "delivered", timestamp: T_DELIVERED }],
          ),
        ),
      );
    } finally {
      globalThis.setTimeout = realSetTimeout;
    }
    const lines = loud.mock.calls.map((call) => String(call[0]));
    loud.mockRestore();
    expect(res.status).toBe(200);
    expect(
      lines.some((line) => line.includes("could not store inbox messages")),
    ).toBe(true);
    // Before the inbox: the opt-out. After it: the state.
    expect(optOutUpdates()).toHaveLength(1);
    expect(bookingEventUpdates()).toHaveLength(1);
  });

  test("an inbox answer that is an error is the same: logged, 200, the rest intact", async () => {
    const loud = spyOn(console, "error").mockImplementation(() => {});
    inboxRpc = () => ({ data: null, error: { message: "connection refused" } });
    const res = await POST(
      signed(
        mixed(
          [textMessage("wamid.IN1", "34600112233", "Hola")],
          [{ id: "wamid.OUT", status: "read", timestamp: T_READ }],
        ),
      ),
    );
    loud.mockRestore();
    expect(res.status).toBe(200);
    expect(bookingEventUpdates()).toHaveLength(2);
  });

  test("an unsigned request stores nothing", async () => {
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const res = await POST(
      new NextRequest("https://app.example.test/api/webhooks/whatsapp", {
        method: "POST",
        body: JSON.stringify(inbound("34600112233", "Hola")),
        headers: { "x-hub-signature-256": `sha256=${"0".repeat(64)}` },
      }),
    );
    quiet.mockRestore();
    expect(res.status).toBe(403);
    expect(inboxCalls).toEqual([]);
  });

  test("text a client wrote is stored as the plain text it is", async () => {
    const override = String.fromCharCode(0x202e);
    const nul = String.fromCharCode(0);
    await POST(
      signed(
        said(
          "34600112233",
          `<img src=x onerror=alert(1)>${override} hola${nul}`,
        ),
      ),
    );
    const body = String(inboxCalls[0]!.p_body);
    expect(body).toContain("<img src=x onerror=alert(1)>");
    expect(body).not.toContain(override);
    expect(body).not.toContain(nul);
  });
});

describe("the inbox: a client's file", () => {
  const MEDIA_ID = "5551234";
  const INFO_URL = `https://graph.facebook.com/v21.0/${MEDIA_ID}`;
  const FILE_URL =
    "https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=5551234&hash=secret";
  const PHOTO = new TextEncoder().encode("a photo, more or less");
  const image = {
    id: "wamid.IMG",
    from: "34600112233",
    type: "image",
    image: { id: MEDIA_ID, mime_type: "image/jpeg" },
  };

  let routes: Record<string, () => Response> = {};
  let asked: string[] = [];
  let fetchSpy: ReturnType<typeof spyOn>;
  const previousToken = process.env.WHATSAPP_ACCESS_TOKEN;

  beforeAll(() => {
    fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async (
      input: RequestInfo | URL,
    ) => {
      const url = typeof input === "string" ? input : String(input);
      asked.push(url);
      const route = routes[url];
      // Nothing here may reach the network: an address the test did not
      // expect is a bug.
      if (!route) throw new Error(`unexpected request to ${url}`);
      return route();
    }) as unknown as typeof fetch);
  });

  afterAll(() => {
    fetchSpy.mockRestore();
    if (previousToken === undefined) delete process.env.WHATSAPP_ACCESS_TOKEN;
    else process.env.WHATSAPP_ACCESS_TOKEN = previousToken;
  });

  beforeEach(() => {
    process.env.WHATSAPP_ACCESS_TOKEN = "test-token";
    asked = [];
    inboxMessageRow = {
      conversation_id: INBOX_CONVERSATION,
      media: {
        path: null,
        mime: "image/jpeg",
        size: null,
        sha256: null,
        filename: null,
        metaMediaId: MEDIA_ID,
        state: "pending",
      },
    };
    routes = {
      [INFO_URL]: () =>
        new Response(
          JSON.stringify({
            url: FILE_URL,
            mime_type: "image/jpeg",
            file_size: PHOTO.byteLength,
          }),
          { status: 200 },
        ),
      [FILE_URL]: () =>
        new Response(new Uint8Array(PHOTO), {
          status: 200,
          headers: { "content-type": "image/jpeg" },
        }),
    };
  });

  test("it is recorded as waiting, then copied to the private bucket under its conversation and message", async () => {
    const res = await POST(signed(inboundMessage(image)));
    expect(res.status).toBe(200);
    expect(inboxCalls[0]!.p_media).toMatchObject({
      metaMediaId: MEDIA_ID,
      state: "pending",
      path: null,
    });
    expect(storageUploads).toEqual([
      {
        bucket: "whatsapp-media",
        path: `${INBOX_CONVERSATION}/msg-of-wamid.IMG.jpg`,
        contentType: "image/jpeg",
      },
    ]);
    const written = mediaWrites();
    expect(written).toHaveLength(1);
    const media = (
      argsOf(written[0]!.chain, "update")?.[0] as {
        media: Record<string, unknown>;
      }
    ).media;
    expect(media).toMatchObject({
      state: "stored",
      path: `${INBOX_CONVERSATION}/msg-of-wamid.IMG.jpg`,
      size: PHOTO.byteLength,
    });
  });

  test("only Meta is asked for it", async () => {
    await POST(signed(inboundMessage(image)));
    expect(asked).toEqual([INFO_URL, FILE_URL]);
  });

  test("a download that fails leaves the file pending and costs the rest of the payload nothing", async () => {
    const quiet = spyOn(console, "warn").mockImplementation(() => {});
    contacts = [{ id: "c-1", phone: "600 11 22 33" }];
    routes[INFO_URL] = () =>
      new Response(JSON.stringify({ error: { message: "down" } }), {
        status: 503,
      });
    const res = await POST(
      signed(
        mixed(
          [
            image,
            // A STOP from the same number, in the same payload.
            textMessage("wamid.STOP", "34600112233", "STOP"),
          ],
          [{ id: "wamid.OUT", status: "delivered", timestamp: T_DELIVERED }],
        ),
      ),
    );
    quiet.mockRestore();
    expect(res.status).toBe(200);
    // Both messages are stored; the file is still waiting.
    expect(inboxCalls.map((c) => c.p_provider_id)).toEqual([
      "wamid.IMG",
      "wamid.STOP",
    ]);
    expect(storageUploads).toEqual([]);
    expect(mediaWrites()).toHaveLength(0);
    // The opt-out and the state were applied all the same.
    expect(optOutUpdates()).toHaveLength(1);
    expect(bookingEventUpdates()).toHaveLength(1);
  });

  test("a client's file that Meta cannot give any more is marked failed, and the answer is still 200", async () => {
    const quiet = spyOn(console, "warn").mockImplementation(() => {});
    routes[INFO_URL] = () => new Response("{}", { status: 404 });
    const res = await POST(signed(inboundMessage(image)));
    quiet.mockRestore();
    expect(res.status).toBe(200);
    const media = (
      argsOf(mediaWrites()[0]!.chain, "update")?.[0] as {
        media: Record<string, unknown>;
      }
    ).media;
    expect(media.state).toBe("failed");
  });

  test("with no WhatsApp token the file waits and nothing is asked", async () => {
    delete process.env.WHATSAPP_ACCESS_TOKEN;
    const res = await POST(signed(inboundMessage(image)));
    expect(res.status).toBe(200);
    expect(asked).toEqual([]);
    expect(mediaWrites()).toHaveLength(0);
  });

  test("a text message copies nothing", async () => {
    await POST(signed(said("34600112233", "Hola")));
    expect(asked).toEqual([]);
    expect(storageUploads).toEqual([]);
  });
});

describe("the inbox: the states of what the dashboard sent", () => {
  test("a state moves the inbox's message on, and nothing else is written for it", async () => {
    inboxStatusMatches = true;
    const loud = spyOn(console, "error").mockImplementation(() => {});
    const res = await POST(
      signed(
        states({
          id: "wamid.OUT",
          status: "delivered",
          timestamp: T_DELIVERED,
        }),
      ),
    );
    const logged = loud.mock.calls.length;
    loud.mockRestore();
    expect(res.status).toBe(200);
    expect(logged).toBe(0);
    const writes = inboxWrites();
    expect(writes).toHaveLength(1);
    expect(argsOf(writes[0]!.chain, "update")?.[0]).toEqual({
      status: "delivered",
    });
    expect(argsOf(writes[0]!.chain, "eq")).toEqual([
      "provider_id",
      "wamid.OUT",
    ]);
    // Never backwards: the database is told which states may precede it.
    expect(argsOf(writes[0]!.chain, "in")).toEqual(["status", ["sent"]]);
    expect(bookingEventUpdates()).toHaveLength(0);
  });

  test("a read may follow a sent or a delivered, and a failure anything", async () => {
    inboxStatusMatches = true;
    await POST(
      signed(
        states(
          { id: "wamid.OUT", status: "read" },
          { id: "wamid.OUT2", status: "failed" },
        ),
      ),
    );
    const ins = inboxWrites().map((q) => argsOf(q.chain, "in")?.[1]);
    expect(ins).toEqual([
      ["sent", "delivered"],
      ["sent", "delivered", "read"],
    ]);
  });

  test("a failure is written with Meta's reason", async () => {
    inboxStatusMatches = true;
    await POST(
      signed({
        entry: [
          {
            changes: [
              {
                field: "messages",
                value: {
                  statuses: [
                    {
                      id: "wamid.OUT",
                      status: "failed",
                      errors: [
                        { code: 131047, message: "Re-engagement message" },
                      ],
                    },
                  ],
                },
              },
            ],
          },
        ],
      }),
    );
    expect(argsOf(inboxWrites()[0]!.chain, "update")?.[0]).toEqual({
      status: "failed",
      error: "131047: Re-engagement message",
    });
  });

  test("a message that is not the inbox's falls through to the booking history, as before", async () => {
    inboxStatusMatches = false;
    await POST(signed(states({ id: "wamid.1", status: "delivered" })));
    expect(inboxWrites()).toHaveLength(1);
    expect(bookingEventUpdates()).toHaveLength(1);
  });

  test("a campaign's message is the campaign's: the inbox is not even asked", async () => {
    rpcAnswer = { data: true, error: null };
    inboxStatusMatches = true;
    await POST(signed(states({ id: "wamid.1", status: "read" })));
    expect(inboxWrites()).toHaveLength(0);
    expect(bookingEventUpdates()).toHaveLength(0);
  });

  test("an inbox that cannot be written is logged and the booking history is still tried", async () => {
    const loud = spyOn(console, "error").mockImplementation(() => {});
    inboxStatusError = "relation does not exist";
    const res = await POST(
      signed(states({ id: "wamid.1", status: "delivered" })),
    );
    const lines = loud.mock.calls.map((call) => String(call[0]));
    loud.mockRestore();
    expect(res.status).toBe(200);
    expect(
      lines.some((line) => line.includes("could not record inbox receipt")),
    ).toBe(true);
    expect(bookingEventUpdates()).toHaveLength(1);
  });

  test("a payload that carries a delivered and a read for one message writes the furthest once", async () => {
    inboxStatusMatches = true;
    await POST(
      signed(
        states(
          { id: "wamid.OUT", status: "delivered" },
          { id: "wamid.OUT", status: "read" },
        ),
      ),
    );
    const writes = inboxWrites();
    expect(writes).toHaveLength(1);
    expect(argsOf(writes[0]!.chain, "update")?.[0]).toEqual({ status: "read" });
  });
});

describe("the inbox: the automatic welcome", () => {
  const welcomeReads = () =>
    log.filter((q) => q.table === "app_settings" && !has(q.chain, "upsert"));
  const messageInserts = () =>
    log.filter(
      (q) => q.table === "whatsapp_messages" && has(q.chain, "insert"),
    );

  test("a new message hands its conversation to the welcome, which reads the setting once; switched off (the default) it writes and sends nothing", async () => {
    const res = await POST(signed(said("34600112233", "Hola")));
    expect(res.status).toBe(200);
    expect(welcomeReads()).toHaveLength(1);
    expect(messageInserts()).toEqual([]);
  });

  test("a payload with several messages of one number reads the setting once", async () => {
    const res = await POST(
      signed({
        entry: [
          {
            changes: [
              {
                field: "messages",
                value: {
                  messages: [
                    textMessage("wamid.A", "34600112233", "Hola"),
                    textMessage("wamid.B", "34600112233", "¿Hay hueco?"),
                  ],
                },
              },
            ],
          },
        ],
      }),
    );
    expect(res.status).toBe(200);
    expect(inboxCalls).toHaveLength(2);
    expect(welcomeReads()).toHaveLength(1);
  });

  test("a message nobody wrote (a reaction) is not even a candidate: the setting is not read", async () => {
    await POST(
      signed(
        inboundMessage({
          id: "wamid.R",
          from: "34600112233",
          type: "reaction",
          reaction: { message_id: "wamid.X", emoji: "👍" },
          timestamp: "1796637600",
        }),
      ),
    );
    expect(inboxCalls).toHaveLength(1);
    expect(welcomeReads()).toEqual([]);
  });

  test("a repeated delivery stores nothing new, so there is nothing to welcome", async () => {
    inboxRpc = (args) => ({
      data: [
        {
          conversation_id: INBOX_CONVERSATION,
          message_id: `msg-of-${String(args.p_provider_id)}`,
          inserted: false,
        },
      ],
      error: null,
    });
    await POST(signed(said("34600112233", "Hola")));
    expect(welcomeReads()).toEqual([]);
  });

  test("a setting that is damaged is off: 200, nothing written, and the states of the payload are still recorded", async () => {
    welcomeRow = { value: { enabled: "yes", es: 1 } };
    inboxStatusMatches = true;
    const res = await POST(
      signed(
        mixed(
          [textMessage("wamid.IN1", "34600112233", "Hola")],
          [{ id: "wamid.OUT", status: "read" }],
        ),
      ),
    );
    expect(res.status).toBe(200);
    expect(messageInserts()).toEqual([]);
    expect(inboxWrites()).toHaveLength(1);
  });
});
