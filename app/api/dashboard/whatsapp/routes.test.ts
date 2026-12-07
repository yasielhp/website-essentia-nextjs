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
import { fakeStorage } from "@/lib/whatsapp/inbox/admin-harness";
import {
  fakeInboxDb,
  uuid,
  type Row,
} from "@/lib/whatsapp/inbox/fake-inbox-db";
import { routeHarness } from "./route-harness";

/**
 * The four read routes of the WhatsApp inbox, run for real with the session
 * check and the database replaced (`route-harness.ts`). What matters: they are
 * for administrators alone and refuse every other way of asking before anything
 * is read; nothing is cached; the query is strict; what leaves is exactly the
 * contract's shape; and a failure says one word, never the database's.
 */

const harness = routeHarness();
const { state } = harness;
let quiet: ReturnType<typeof spyOn> | undefined;

type Handler = (
  request: Request,
  context?: { params: Promise<Record<string, string>> },
) => Promise<Response>;
let summary: Handler;
let conversations: Handler;
let messages: Handler;
let media: Handler;
let retryMedia: Handler;
let sendMedia: Handler;
let templates: Handler;
let threadContext: Handler;
let byContact: Handler;

const MIN = 60_000;
const HOUR = 3_600_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const C = uuid(101);
const M = uuid(504);

let tables: {
  whatsapp_conversations: Row[];
  whatsapp_messages: Row[];
  contacts: Row[];
  whatsapp_templates: Row[];
  whatsapp_suppressed_phones: Row[];
  bookings: Row[];
  booking_events: Row[];
  campaign_recipients: Row[];
  campaigns: Row[];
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
    whatsapp_templates: [],
    whatsapp_suppressed_phones: [],
    bookings: [],
    booking_events: [],
    campaign_recipients: [],
    campaigns: [],
    ...data,
  };
  const made = fakeInboxDb(tables, options);
  log = made.log;
  state.database = made.db;
}

beforeAll(async () => {
  await harness.install();
  summary = (await import("./summary/route")).GET as Handler;
  conversations = (await import("./conversations/route")).GET as Handler;
  messages = (await import("./conversations/[id]/messages/route"))
    .GET as Handler;
  media = (await import("./media/[messageId]/route")).GET as Handler;
  retryMedia = (await import("./media/[messageId]/retry/route"))
    .POST as Handler;
  sendMedia = (await import("./conversations/[id]/media/route"))
    .POST as Handler;
  templates = (await import("./conversations/[id]/templates/route"))
    .GET as Handler;
  threadContext = (await import("./conversations/[id]/context/route"))
    .GET as Handler;
  byContact = (await import("./by-contact/[contactId]/route")).GET as Handler;
});

afterAll(() => harness.restore());

// A spy that is not put back is the next file's: `spyOn` on a method already
// spied hands back the same mock, with its calls.
afterEach(() => {
  quiet?.mockRestore();
  quiet = undefined;
});

beforeEach(() => {
  harness.reset();
  quiet?.mockRestore();
  quiet = spyOn(console, "error").mockImplementation(() => {});
  state.storage = fakeStorage().storage;
  load();
});

const ORIGIN = "https://admin.test";

/** A request with, or without, the bearer header the dashboard sends. */
function request(
  path: string,
  token: string | null = "good-token",
  method = "GET",
) {
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers: token === null ? {} : { Authorization: `Bearer ${token}` },
  });
}

/** Every route, as the way to call it. */
const ROUTES: {
  name: string;
  path: string;
  /** The routes that ask for something to be DONE take a POST, not a GET. */
  method?: "POST";
  /** False: a database that fails does not make the call fail (see its own test). */
  failsWithTheDatabase?: false;
  call: (req: Request) => Promise<Response>;
}[] = [
  {
    name: "summary",
    path: "/api/dashboard/whatsapp/summary",
    call: (r) => summary(r),
  },
  {
    name: "conversations",
    path: "/api/dashboard/whatsapp/conversations",
    call: (r) => conversations(r),
  },
  {
    name: "messages",
    path: `/api/dashboard/whatsapp/conversations/${C}/messages`,
    call: (r) => messages(r, { params: Promise.resolve({ id: C }) }),
  },
  {
    name: "media",
    path: `/api/dashboard/whatsapp/media/${M}`,
    call: (r) => media(r, { params: Promise.resolve({ messageId: M }) }),
  },
  {
    name: "retry a file",
    path: `/api/dashboard/whatsapp/media/${M}/retry`,
    method: "POST",
    failsWithTheDatabase: false,
    call: (r) => retryMedia(r, { params: Promise.resolve({ messageId: M }) }),
  },
  {
    name: "send a file",
    path: `/api/dashboard/whatsapp/conversations/${C}/media`,
    method: "POST",
    failsWithTheDatabase: false,
    call: (r) => sendMedia(r, { params: Promise.resolve({ id: C }) }),
  },
  {
    name: "templates",
    path: `/api/dashboard/whatsapp/conversations/${C}/templates`,
    call: (r) => templates(r, { params: Promise.resolve({ id: C }) }),
  },
  {
    name: "context",
    path: `/api/dashboard/whatsapp/conversations/${C}/context`,
    call: (r) => threadContext(r, { params: Promise.resolve({ id: C }) }),
  },
  {
    name: "by-contact",
    path: `/api/dashboard/whatsapp/by-contact/${uuid(301)}`,
    call: (r) =>
      byContact(r, { params: Promise.resolve({ contactId: uuid(301) }) }),
  },
];

const json = async (response: Response) => (await response.json()) as unknown;

describe("who may ask", () => {
  for (const route of ROUTES) {
    describe(route.name, () => {
      test("an administrator, and nobody else, reaches the database", async () => {
        load({
          whatsapp_conversations: [conversation(1)],
          whatsapp_messages: [message(4, C)],
        });
        for (const role of ["staff", "partner", "client"]) {
          harness.reset();
          state.role = role;
          const response = await route.call(
            request(route.path, "good-token", route.method),
          );
          expect(response.status).toBe(403);
          expect(await json(response)).toEqual({ error: "forbidden" });
          expect(response.headers.get("cache-control")).toBe("no-store");
        }
        expect(log).toHaveLength(0);
        expect(state.clientMade).toBe(false);
      });

      test("no header, a header that is not a bearer one, an empty bearer and a token that does not check out are all refused with a 401", async () => {
        load({ whatsapp_conversations: [conversation(1)] });
        const method = route.method ?? "GET";
        const none = new Request(`${ORIGIN}${route.path}`, { method });
        const basic = new Request(`${ORIGIN}${route.path}`, {
          method,
          headers: { Authorization: "Basic dXNlcjpwYXNz" },
        });
        const empty = new Request(`${ORIGIN}${route.path}`, {
          method,
          headers: { Authorization: "Bearer   " },
        });
        for (const req of [none, basic, empty]) {
          const response = await route.call(req);
          expect(response.status).toBe(401);
          expect(await json(response)).toEqual({ error: "forbidden" });
          expect(response.headers.get("cache-control")).toBe("no-store");
        }
        // A token the Auth server does not know is no session at all.
        state.role = null;
        const unknown = await route.call(
          request(route.path, "good-token", route.method),
        );
        expect(unknown.status).toBe(401);
        expect(await json(unknown)).toEqual({ error: "forbidden" });
        expect(log).toHaveLength(0);
        expect(state.clientMade).toBe(false);
      });

      test("the role asked for is the administrator's, and no other, every time it is asked", async () => {
        load({
          whatsapp_conversations: [conversation(1)],
          whatsapp_messages: [message(4, C)],
        });
        await route.call(request(route.path, "good-token", route.method));
        expect(state.asked.length).toBeGreaterThan(0);
        for (const asked of state.asked) {
          expect(asked.allowed).toEqual(["admin"]);
        }
      });

      test("the role is asked before a bad query is even looked at", async () => {
        state.role = "staff";
        const response = await route.call(
          request(`${route.path}?nope=1`, "good-token", route.method),
        );
        expect(response.status).toBe(403);
      });
    });
  }
});

describe("what an administrator is given", () => {
  test("summary: the two numbers and nothing else, never cached", async () => {
    load({
      whatsapp_conversations: [
        conversation(1, { unread_count: 2 }),
        conversation(2, { unread_count: 3, unanswered_since: null }),
        conversation(3, { status: "closed", unread_count: 9 }),
      ],
    });
    const response = await summary(request("/api/dashboard/whatsapp/summary"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await json(response)).toEqual({ unread: 5, unanswered: 1 });
  });

  test("conversations: the page and the way to the next, in the contract's shape", async () => {
    load({
      whatsapp_conversations: Array.from({ length: 31 }, (_, i) =>
        conversation(i + 1),
      ),
    });
    const first = await conversations(
      request("/api/dashboard/whatsapp/conversations?filter=all"),
    );
    expect(first.status).toBe(200);
    expect(first.headers.get("cache-control")).toBe("no-store");
    const page = (await json(first)) as {
      conversations: { id: string }[];
      nextCursor: string | null;
    };
    expect(Object.keys(page).sort()).toEqual(["conversations", "nextCursor"]);
    expect(page.conversations).toHaveLength(30);
    expect(typeof page.nextCursor).toBe("string");

    const second = await conversations(
      request(
        `/api/dashboard/whatsapp/conversations?filter=all&cursor=${encodeURIComponent(page.nextCursor!)}`,
      ),
    );
    const rest = (await json(second)) as {
      conversations: { id: string }[];
      nextCursor: string | null;
    };
    expect(rest.conversations).toHaveLength(1);
    expect(rest.nextCursor).toBeNull();
    const all = [...page.conversations, ...rest.conversations].map((c) => c.id);
    expect(new Set(all).size).toBe(31);
  });

  test("conversations: «unanswered» is the default, and a search is read", async () => {
    load({
      whatsapp_conversations: [
        conversation(1, { profile_name: "Ana WA" }),
        conversation(2, { profile_name: "Luis WA", unanswered_since: null }),
      ],
    });
    const base = "/api/dashboard/whatsapp/conversations";
    const plain = (await json(await conversations(request(base)))) as {
      conversations: { id: string }[];
    };
    expect(plain.conversations.map((c) => c.id)).toEqual([uuid(101)]);
    const found = (await json(
      await conversations(request(`${base}?filter=all&q=Luis`)),
    )) as { conversations: { id: string }[] };
    expect(found.conversations.map((c) => c.id)).toEqual([uuid(102)]);
    // An empty search is no search.
    const empty = (await json(
      await conversations(request(`${base}?filter=all&q=`)),
    )) as { conversations: unknown[] };
    expect(empty.conversations).toHaveLength(2);
  });

  test("messages: the conversation, its messages oldest first and whether there are earlier ones", async () => {
    load({
      whatsapp_conversations: [conversation(1)],
      whatsapp_messages: [message(3, C), message(1, C), message(2, C)],
    });
    const response = await messages(
      request(`/api/dashboard/whatsapp/conversations/${C}/messages`),
      { params: Promise.resolve({ id: C }) },
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = (await json(response)) as {
      conversation: { id: string };
      messages: { id: string; text: string }[];
      hasEarlier: boolean;
    };
    expect(Object.keys(body).sort()).toEqual([
      "conversation",
      "hasEarlier",
      "messages",
    ]);
    expect(body.conversation.id).toBe(C);
    expect(body.messages.map((m) => m.text)).toEqual([
      "texto 1",
      "texto 2",
      "texto 3",
    ]);
    expect(body.hasEarlier).toBe(false);
    // Nothing the screen has no use for.
    expect(JSON.stringify(body)).not.toMatch(
      /provider|author_user|wamid|conversation_id/,
    );
  });

  test("messages: `after` reads only what came since", async () => {
    load({
      whatsapp_conversations: [conversation(1)],
      whatsapp_messages: [message(1, C), message(2, C), message(3, C)],
    });
    const response = await messages(
      request(
        `/api/dashboard/whatsapp/conversations/${C}/messages?after=${uuid(501)}`,
      ),
      { params: Promise.resolve({ id: C }) },
    );
    const body = (await json(response)) as { messages: { text: string }[] };
    expect(body.messages.map((m) => m.text)).toEqual(["texto 2", "texto 3"]);
  });

  test("templates: what may be offered, in the contract's shape, never cached", async () => {
    load({
      whatsapp_conversations: [conversation(1)],
      whatsapp_templates: [
        {
          id: uuid(401),
          name: "seguimos_por_aqui",
          language: "es",
          category: "UTILITY",
          status: "APPROVED",
          body: "Hola {{1}}, hemos leído tu mensaje.",
          param_count: 1,
          unsupported_reason: null,
          buttons: [],
        },
        {
          id: uuid(402),
          name: "oferta",
          language: "es",
          category: "MARKETING",
          status: "APPROVED",
          body: "Oferta {{1}}",
          param_count: 1,
          unsupported_reason: null,
          buttons: [],
        },
      ],
    });
    const response = await templates(
      request(`/api/dashboard/whatsapp/conversations/${C}/templates`),
      { params: Promise.resolve({ id: C }) },
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await json(response)).toEqual({
      locale: "es",
      blocked: false,
      templates: [
        {
          id: uuid(401),
          name: "seguimos_por_aqui",
          language: "es",
          body: "Hola {{1}}, hemos leído tu mensaje.",
          paramCount: 1,
        },
      ],
    });
  });

  test("templates: a number that said STOP is `blocked`, with nothing to choose from", async () => {
    load({
      whatsapp_conversations: [conversation(1, { phone: "+34600001001" })],
      whatsapp_suppressed_phones: [{ phone: "+34600001001", reason: "stop" }],
    });
    const response = await templates(
      request(`/api/dashboard/whatsapp/conversations/${C}/templates`),
      { params: Promise.resolve({ id: C }) },
    );
    expect(await json(response)).toEqual({
      locale: "es",
      blocked: true,
      templates: [],
    });
  });

  test("templates: the language may be asked for, and only the two the centre writes in", async () => {
    load({ whatsapp_conversations: [conversation(1)] });
    const base = `/api/dashboard/whatsapp/conversations/${C}/templates`;
    const english = await templates(request(`${base}?locale=en`), {
      params: Promise.resolve({ id: C }),
    });
    expect(((await json(english)) as { locale: string }).locale).toBe("en");
    const french = await templates(request(`${base}?locale=fr`), {
      params: Promise.resolve({ id: C }),
    });
    expect(french.status).toBe(400);
    const twice = await templates(request(`${base}?locale=en&locale=es`), {
      params: Promise.resolve({ id: C }),
    });
    expect(twice.status).toBe(400);
  });

  test("context: the notices the system already sent to her, in the contract's shape, never cached", async () => {
    load({
      whatsapp_conversations: [
        conversation(1, { phone: "+34600001001", contact_id: uuid(301) }),
      ],
      contacts: [{ id: uuid(301), email: "ana@example.test" }],
      bookings: [
        { id: uuid(601), contact_id: uuid(301), created_at: ago(HOUR) },
      ],
      booking_events: [
        {
          id: uuid(701),
          booking_id: uuid(601),
          channel: "whatsapp",
          status: "delivered",
          summary: "Confirmación enviada por WhatsApp",
          recipient: "+34600001001",
          provider_id: "wamid.SECRET",
          payload: { secret: true },
          created_at: ago(HOUR),
        },
      ],
    });
    const response = await threadContext(
      request(`/api/dashboard/whatsapp/conversations/${C}/context`),
      { params: Promise.resolve({ id: C }) },
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await json(response)).toEqual({
      lines: [
        {
          id: `booking:${uuid(701)}`,
          at: expect.any(String),
          source: "booking",
          channel: "whatsapp",
          title: "Confirmación enviada por WhatsApp",
          status: "delivered",
        },
      ],
    });
  });

  test("by-contact: the conversation of a contact, or null, never cached", async () => {
    load({
      whatsapp_conversations: [conversation(1, { contact_id: uuid(301) })],
    });
    const found = await byContact(
      request(`/api/dashboard/whatsapp/by-contact/${uuid(301)}`),
      { params: Promise.resolve({ contactId: uuid(301) }) },
    );
    expect(found.status).toBe(200);
    expect(found.headers.get("cache-control")).toBe("no-store");
    expect(await json(found)).toEqual({ conversationId: C });
    const none = await byContact(
      request(`/api/dashboard/whatsapp/by-contact/${uuid(399)}`),
      { params: Promise.resolve({ contactId: uuid(399) }) },
    );
    expect(await json(none)).toEqual({ conversationId: null });
    const bad = await byContact(
      request("/api/dashboard/whatsapp/by-contact/nope"),
      { params: Promise.resolve({ contactId: "nope" }) },
    );
    expect(bad.status).toBe(400);
  });

  test("media: a signed address of 60 seconds, in the contract's shape, never cached", async () => {
    const storage = fakeStorage();
    state.storage = storage.storage;
    load({
      whatsapp_conversations: [conversation(1)],
      whatsapp_messages: [
        message(4, C, {
          kind: "image",
          body: null,
          media: {
            path: `${C}/${M}.jpg`,
            mime: "image/jpeg",
            size: 10,
            sha256: "abc",
            filename: null,
            metaMediaId: "777",
            state: "stored",
          },
        }),
      ],
    });
    const response = await media(
      request(`/api/dashboard/whatsapp/media/${M}`),
      { params: Promise.resolve({ messageId: M }) },
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await json(response)).toEqual({
      url: `https://storage.test/object/sign/whatsapp-media/${C}/${M}.jpg?token=t`,
      expiresIn: 60,
      mime: "image/jpeg",
      filename: null,
      inline: true,
    });
    expect(storage.signed).toHaveLength(1);
  });

  test("media: a file not copied (yet) is a 409 that says where its copy stands, and gets no address", async () => {
    const storage = fakeStorage();
    state.storage = storage.storage;
    for (const copy of ["pending", "failed", "too_large"]) {
      load({
        whatsapp_conversations: [conversation(1)],
        whatsapp_messages: [
          message(4, C, {
            kind: "document",
            body: null,
            media: {
              path: null,
              mime: "application/pdf",
              size: null,
              sha256: null,
              filename: "a.pdf",
              metaMediaId: "777",
              state: copy,
            },
          }),
        ],
      });
      const response = await media(
        request(`/api/dashboard/whatsapp/media/${M}`),
        { params: Promise.resolve({ messageId: M }) },
      );
      expect(response.status).toBe(409);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await json(response)).toEqual({
        error: "not_stored",
        state: copy,
      });
    }
    expect(storage.signed).toEqual([]);
  });
});

describe("copying a file again", () => {
  const META_INFO = "https://graph.facebook.com/v21.0/777";
  const META_FILE =
    "https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=777";

  const withFile = (copy: string) =>
    load({
      whatsapp_conversations: [conversation(1)],
      whatsapp_messages: [
        message(4, C, {
          kind: "image",
          body: null,
          media: {
            path: null,
            mime: "image/jpeg",
            size: null,
            sha256: null,
            filename: null,
            metaMediaId: "777",
            state: copy,
          },
        }),
      ],
    });

  const retry = (id = M) =>
    retryMedia(
      request(`/api/dashboard/whatsapp/media/${id}/retry`, "t", "POST"),
      {
        params: Promise.resolve({ messageId: id }),
      },
    );

  test("the module is a POST and nothing a GET could cause", async () => {
    const route = await import("./media/[messageId]/retry/route");
    expect(Object.keys(route).sort()).toEqual([
      "POST",
      "dynamic",
      "maxDuration",
    ]);
    expect(route.maxDuration).toBe(60);
  });

  test("a file that failed is copied again, once, and the answer says where it stands", async () => {
    const asked: string[] = [];
    const spy = spyOn(globalThis, "fetch").mockImplementation((async (
      input: RequestInfo | URL,
    ) => {
      const url = String(input);
      asked.push(url);
      if (url === META_INFO) {
        return new Response(
          JSON.stringify({ url: META_FILE, mime_type: "image/jpeg" }),
          { status: 200 },
        );
      }
      if (url === META_FILE) {
        return new Response(new TextEncoder().encode("a photo"), {
          status: 200,
          headers: { "content-type": "image/jpeg" },
        });
      }
      throw new Error(`unexpected request to ${url}`);
    }) as unknown as typeof fetch);
    const previous = process.env.WHATSAPP_ACCESS_TOKEN;
    process.env.WHATSAPP_ACCESS_TOKEN = "test-token";
    try {
      const uploads: string[] = [];
      state.storage = {
        from: (bucket: string) => ({
          upload: async (path: string) => {
            uploads.push(`${bucket}/${path}`);
            return { data: { path }, error: null };
          },
        }),
      };
      withFile("failed");
      const response = await retry();
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await json(response)).toEqual({ state: "stored" });
      expect(asked).toEqual([META_INFO, META_FILE]);
      expect(uploads).toEqual([`whatsapp-media/${C}/${M}.jpg`]);
      expect((tables.whatsapp_messages[0]!.media as Row).state).toBe("stored");
    } finally {
      spy.mockRestore();
      if (previous === undefined) delete process.env.WHATSAPP_ACCESS_TOKEN;
      else process.env.WHATSAPP_ACCESS_TOKEN = previous;
    }
  });

  test("a file that is already final is `skipped` and Meta is not asked", async () => {
    const spy = spyOn(globalThis, "fetch").mockImplementation((async () => {
      throw new Error("no network in a test");
    }) as unknown as typeof fetch);
    try {
      withFile("stored");
      expect(await json(await retry())).toEqual({ state: "skipped" });
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  test("an id that is no id is a 400, one that is nobody's a 404", async () => {
    withFile("failed");
    const bad = await retry("nope");
    expect(bad.status).toBe(400);
    expect(await json(bad)).toEqual({ error: "invalid" });
    const nobody = await retry(uuid(777));
    expect(nobody.status).toBe(404);
    expect(await json(nobody)).toEqual({ error: "not_found" });
  });

  test("a database that fails leaves the file waiting, and says nothing of the database", async () => {
    load(
      {
        whatsapp_conversations: [conversation(1)],
        whatsapp_messages: [message(4, C)],
      },
      { fail: () => true },
    );
    const response = await retry();
    expect(response.status).toBe(200);
    expect(await json(response)).toEqual({ state: "pending" });
  });
});

describe("the query is strict", () => {
  test("a key a route does not take is refused by every route, and nothing is read", async () => {
    load({ whatsapp_conversations: [conversation(1)] });
    for (const route of ROUTES) {
      const response = await route.call(
        request(`${route.path}?extra=1`, "good-token", route.method),
      );
      expect(response.status).toBe(400);
      expect(await json(response)).toEqual({ error: "invalid" });
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
    expect(log).toHaveLength(0);
  });

  test("a key given twice is refused", async () => {
    const base = "/api/dashboard/whatsapp/conversations";
    for (const query of [
      "?filter=all&filter=closed",
      "?q=a&q=b",
      "?cursor=x&cursor=y",
    ]) {
      const response = await conversations(request(`${base}${query}`));
      expect(response.status).toBe(400);
    }
    const response = await messages(
      request(
        `/api/dashboard/whatsapp/conversations/${C}/messages?after=${uuid(501)}&after=${uuid(502)}`,
      ),
      { params: Promise.resolve({ id: C }) },
    );
    expect(response.status).toBe(400);
  });

  test("a value the read does not accept is a 400: a filter, a garbage cursor, an `after` that is no id, a long search", async () => {
    load({ whatsapp_conversations: [conversation(1)] });
    const base = "/api/dashboard/whatsapp/conversations";
    for (const query of [
      "?filter=nope",
      "?filter=",
      "?cursor=%27%29%3Bdrop",
      "?cursor=e30",
      `?q=${"a".repeat(201)}`,
    ]) {
      const response = await conversations(request(`${base}${query}`));
      expect({ query, status: response.status }).toEqual({
        query,
        status: 400,
      });
      expect(await json(response)).toEqual({ error: "invalid" });
    }
    for (const after of ["nope", "1;drop", ""]) {
      const response = await messages(
        request(
          `/api/dashboard/whatsapp/conversations/${C}/messages?after=${after}`,
        ),
        { params: Promise.resolve({ id: C }) },
      );
      expect({ after, status: response.status }).toEqual({
        after,
        status: 400,
      });
    }
  });

  test("an id that is no id is a 400, one that is nobody's a 404", async () => {
    load({ whatsapp_conversations: [conversation(1)] });
    const bad = await messages(
      request("/api/dashboard/whatsapp/conversations/nope/messages"),
      { params: Promise.resolve({ id: "nope" }) },
    );
    expect(bad.status).toBe(400);
    const nobody = await messages(
      request(`/api/dashboard/whatsapp/conversations/${uuid(777)}/messages`),
      { params: Promise.resolve({ id: uuid(777) }) },
    );
    expect(nobody.status).toBe(404);
    expect(await json(nobody)).toEqual({ error: "not_found" });

    const badFile = await media(request("/api/dashboard/whatsapp/media/nope"), {
      params: Promise.resolve({ messageId: "nope" }),
    });
    expect(badFile.status).toBe(400);
    const noFile = await media(
      request(`/api/dashboard/whatsapp/media/${uuid(777)}`),
      { params: Promise.resolve({ messageId: uuid(777) }) },
    );
    expect(noFile.status).toBe(404);
  });
});

describe("a failure says one word", () => {
  test("a database that fails is a 500 with `failed`, and the body has nothing of the database", async () => {
    load(
      {
        whatsapp_conversations: [conversation(1)],
        whatsapp_messages: [message(1, C)],
      },
      { fail: () => true },
    );
    for (const route of ROUTES.filter(
      (candidate) => candidate.failsWithTheDatabase !== false,
    )) {
      const response = await route.call(request(route.path));
      expect(response.status).toBe(500);
      expect(response.headers.get("cache-control")).toBe("no-store");
      const body = await json(response);
      expect(body).toEqual({ error: "failed" });
    }
  });

  test("a session check that blows up is a 500 and not a page of text", async () => {
    // The harness's check throws a plain error: it is not a refusal.
    const real = state.role;
    state.role = "admin";
    const original = state.asked.push.bind(state.asked);
    state.asked.push = () => {
      throw new Error("the auth service is down");
    };
    try {
      const response = await summary(
        request("/api/dashboard/whatsapp/summary"),
      );
      expect(response.status).toBe(500);
      expect(await json(response)).toEqual({ error: "failed" });
    } finally {
      state.asked.push = original;
      state.role = real;
    }
  });
});

describe("sending a file: the door", () => {
  const PATH = `/api/dashboard/whatsapp/conversations/${C}/media`;
  const JPEG = (() => {
    const file = new Uint8Array(64);
    file.set([0xff, 0xd8, 0xff, 0xe0]);
    return file;
  })();
  const call = (form: FormData | null, headers: Record<string, string> = {}) =>
    sendMedia(
      new Request(`${ORIGIN}${PATH}`, {
        method: "POST",
        headers: { Authorization: "Bearer good-token", ...headers },
        ...(form ? { body: form } : {}),
      }),
      { params: Promise.resolve({ id: C }) },
    );
  const formWith = (fields: [string, string | Blob][]) => {
    const form = new FormData();
    for (const [key, value] of fields) form.append(key, value);
    return form;
  };

  test("no form, a form with another field, two files, or no file are all refused (400) before anything is read", async () => {
    load({ whatsapp_conversations: [conversation(1)] });
    for (const form of [
      null,
      formWith([
        ["file", new Blob([JPEG])],
        ["to", "+34600000000"],
      ]),
      formWith([
        ["file", new Blob([JPEG])],
        ["file", new Blob([JPEG])],
      ]),
      formWith([["caption", "solo texto"]]),
      formWith([["file", "not a file"]]),
    ]) {
      const response = await call(form);
      expect(response.status).toBe(400);
      expect(await json(response)).toEqual({ ok: false, error: "invalid" });
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
    expect(log).toHaveLength(0);
  });

  test("a body that says it is too heavy is not even read (413)", async () => {
    const response = await call(formWith([["file", new Blob([JPEG])]]), {
      "content-length": String(6 * 1024 * 1024),
    });
    expect(response.status).toBe(413);
    expect(await json(response)).toEqual({ ok: false, error: "too_large" });
  });

  test("a file that is not a photo, a PDF or an audio is 415 `unsupported`, whatever type the form states", async () => {
    const form = formWith([
      ["file", new Blob(["<html><script>"], { type: "image/jpeg" })],
    ]);
    const response = await call(form);
    expect(response.status).toBe(415);
    expect(await json(response)).toEqual({ ok: false, error: "unsupported" });
    expect(log).toHaveLength(0);
  });

  test("a real photo reaches the core: with WhatsApp not configured here it says so (503) and has written nothing", async () => {
    load({ whatsapp_conversations: [conversation(1)] });
    const response = await call(
      formWith([
        ["file", new Blob([JPEG])],
        ["caption", "Hola"],
      ]),
    );
    expect(response.status).toBe(503);
    expect(await json(response)).toEqual({
      ok: false,
      error: "not_configured",
    });
    expect(tables.whatsapp_messages).toEqual([]);
  });
});
