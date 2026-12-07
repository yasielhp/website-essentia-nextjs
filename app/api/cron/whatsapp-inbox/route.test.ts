import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  setSystemTime,
  spyOn,
  test,
} from "bun:test";
import { NextRequest } from "next/server";
import {
  fakeInboxDb,
  uuid,
  type Row,
} from "@/lib/whatsapp/inbox/fake-inbox-db";
import { memoryStorage } from "@/lib/whatsapp/inbox/fake-storage";

/**
 * The route of the inbox's cron, run for real with the database client, the
 * storage and the mailer replaced (the real modules are put back at the end:
 * `mock.module` is process-wide). What matters here is the route's own part:
 * it refuses without the secret before it makes any client, it sends the
 * office's email to the centre's address without a blind copy, and it answers
 * counts and words. What each job does is in `cron.test.ts` and its modules'.
 */

const NOW = new Date("2026-12-07T10:00:00.000Z");
const MIN = 60_000;
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

const realAdmin = { ...(await import("@/lib/insforge-admin")) };
const realSend = { ...(await import("@/emails/send")) };

let clientMade = 0;
let database: unknown = null;
let storage: unknown = null;
let mails: {
  to: string;
  subject: string;
  html: string;
  blindCopy?: boolean;
}[] = [];

mock.module("@/lib/insforge-admin", () => ({
  ...realAdmin,
  getAdminClient: () => {
    clientMade += 1;
    return { database, storage };
  },
}));
mock.module("@/emails/send", () => ({
  ...realSend,
  sendEmail: async (mail: (typeof mails)[number]) => {
    mails.push(mail);
    return { error: null, id: "email-1" };
  },
}));
afterAll(() => {
  mock.module("@/lib/insforge-admin", () => realAdmin);
  mock.module("@/emails/send", () => realSend);
});

const { GET, POST, maxDuration } = await import("./route");

const SECRET = "cron-secret-for-tests";
const request = (authorization?: string) =>
  new NextRequest("https://example.test/api/cron/whatsapp-inbox", {
    headers: authorization ? { authorization } : {},
  });

function conversation(n: number, over: Row = {}): Row {
  return {
    id: uuid(100 + n),
    phone: `+3460000${String(1000 + n)}`,
    contact_id: null,
    profile_name: `Cliente ${n}`,
    status: "open",
    handler: "team",
    last_inbound_at: ago(30 * MIN),
    last_message_at: ago(30 * MIN),
    last_message_preview: "mensaje privado",
    last_message_direction: "in",
    unread_count: 1,
    unanswered_since: ago(30 * MIN),
    alerted_at: null,
    created_at: ago(60 * MIN),
    updated_at: ago(30 * MIN),
    ...over,
  };
}

const saved = {
  CRON_SECRET: process.env.CRON_SECRET,
  RESEND_API_KEY: process.env.RESEND_API_KEY,
  WHATSAPP_ACCESS_TOKEN: process.env.WHATSAPP_ACCESS_TOKEN,
};
let quiet: ReturnType<typeof spyOn> | undefined;
let tables: { whatsapp_conversations: Row[]; whatsapp_messages: Row[] };

beforeAll(() => {
  // The route's own clock is the real one: it is set for the test.
  setSystemTime(NOW);
});
afterAll(() => {
  setSystemTime();
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

beforeEach(() => {
  process.env.CRON_SECRET = SECRET;
  process.env.RESEND_API_KEY = "re_test";
  delete process.env.WHATSAPP_ACCESS_TOKEN;
  clientMade = 0;
  mails = [];
  quiet = spyOn(console, "error").mockImplementation(() => {});
  spyOn(console, "warn").mockImplementation(() => {});
  tables = {
    whatsapp_conversations: [conversation(1)],
    whatsapp_messages: [],
  };
  database = fakeInboxDb(tables, { now: () => NOW }).db;
  storage = memoryStorage().storage;
});
afterEach(() => quiet?.mockRestore());

describe("who may run it", () => {
  test("refuses to run with no secret set, and makes no client", async () => {
    delete process.env.CRON_SECRET;
    const res = await GET(request(`Bearer ${SECRET}`));
    expect(res.status).toBe(503);
    expect(clientMade).toBe(0);
    expect(mails).toHaveLength(0);
  });

  test("refuses a caller without the secret, the wrong one, or one in the query, and makes no client", async () => {
    expect((await GET(request())).status).toBe(403);
    expect((await GET(request("Bearer wrong"))).status).toBe(403);
    expect((await GET(request(SECRET))).status).toBe(403);
    const inQuery = new NextRequest(
      `https://example.test/api/cron/whatsapp-inbox?secret=${SECRET}`,
    );
    expect((await GET(inQuery)).status).toBe(403);
    expect(clientMade).toBe(0);
    expect(mails).toHaveLength(0);
    expect(tables.whatsapp_conversations[0]!.alerted_at).toBeNull();
  });
});

describe("a run", () => {
  test("with the secret, from either verb, it alerts, and answers counts and words", async () => {
    const res = await POST(request(`Bearer ${SECRET}`));
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({
      ok: true,
      alert: { status: "sent", count: 1 },
      media: { looked: 0, stored: 0, pending: 0, failed: 0, tooLarge: 0 },
      retention: { deleted: 0, files: 0, kept: 0, more: false },
    });
    const text = JSON.stringify(body);
    expect(text).not.toContain("Cliente 1");
    expect(text).not.toContain("mensaje privado");
    expect((await GET(request(`Bearer ${SECRET}`))).status).toBe(200);
  });

  test("the email goes to the centre's own address, with no blind copy, and names the client but never what she wrote", async () => {
    await GET(request(`Bearer ${SECRET}`));
    expect(mails).toHaveLength(1);
    expect(mails[0]).toMatchObject({
      to: "info@essentiawellnessclub.com",
      subject: "WhatsApp: 1 conversación sin responder",
      blindCopy: false,
    });
    expect(mails[0]!.html).toContain("Cliente 1");
    expect(mails[0]!.html).not.toContain("mensaje privado");
    expect(mails[0]!.html).toContain("/dashboard/whatsapp?c=");
  });

  test("with no key for email nothing is stamped and nothing is sent", async () => {
    delete process.env.RESEND_API_KEY;
    const res = await GET(request(`Bearer ${SECRET}`));
    expect(((await res.json()) as { alert: unknown }).alert).toEqual({
      status: "not_configured",
    });
    expect(mails).toHaveLength(0);
    expect(tables.whatsapp_conversations[0]!.alerted_at).toBeNull();
  });

  test("it is allowed a minute, like the other crons", () => {
    expect(maxDuration).toBe(60);
  });
});
