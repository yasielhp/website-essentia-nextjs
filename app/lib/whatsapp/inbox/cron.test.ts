import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type { AlertDeps } from "./alert";
import { runInboxCron } from "./cron";
import { fakeInboxDb, uuid, type Row } from "./fake-inbox-db";
import { memoryStorage } from "./fake-storage";
import { WHATSAPP_MEDIA_BUCKET as BUCKET } from "./bucket";

/**
 * What one run of the inbox's cron does, with fakes for the database, the
 * storage and the mailer, and the network refused: the three jobs run in
 * order, one that throws does not stop the others, and the answer is counts
 * and words, never what a client wrote.
 */

const NOW = new Date("2026-12-07T10:00:00.000Z");
const MIN = 60_000;
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
let quiet: ReturnType<typeof spyOn> | undefined;
let realFetch: typeof fetch;
const savedToken = process.env.WHATSAPP_ACCESS_TOKEN;

beforeEach(() => {
  quiet = spyOn(console, "error").mockImplementation(() => {});
  spyOn(console, "warn").mockImplementation(() => {});
  // WhatsApp is not set up: the copy of a file stops before any request, and
  // the network is refused besides.
  delete process.env.WHATSAPP_ACCESS_TOKEN;
  realFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new Error("the network must not be reached");
  }) as unknown as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  if (savedToken === undefined) delete process.env.WHATSAPP_ACCESS_TOKEN;
  else process.env.WHATSAPP_ACCESS_TOKEN = savedToken;
  quiet?.mockRestore();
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

const pendingFile = (n: number, conversationId: string): Row => ({
  id: uuid(500 + n),
  conversation_id: conversationId,
  direction: "in",
  author: "client",
  kind: "image",
  body: null,
  media: { metaMediaId: String(n), state: "pending", mime: "image/jpeg" },
  provider_id: `wamid.${n}`,
  status: "received",
  error: null,
  sent_at: ago(60 * MIN),
  created_at: ago(60 * MIN),
});

function alertDeps(sent: { subject: string }[] = []): Omit<AlertDeps, "now"> {
  return {
    to: "info@essentia.test",
    appUrl: "https://app.essentia.test",
    isConfigured: () => true,
    send: async (mail) => {
      sent.push(mail);
      return { error: null };
    },
  };
}

describe("one run", () => {
  test("alerts about who waits, copies the files again and deletes what is past its retention, and says how many of each", async () => {
    const waiting = conversation(1);
    const old = conversation(2, {
      last_message_at: "2025-01-01T00:00:00.000Z",
      unanswered_since: null,
    });
    const tables = {
      whatsapp_conversations: [waiting, old],
      whatsapp_messages: [pendingFile(1, waiting.id as string)],
    };
    const { db } = fakeInboxDb(tables, { now: () => NOW });
    const files = memoryStorage({ [BUCKET]: [`${old.id}/a.jpg`] });
    const sent: { subject: string }[] = [];

    const result = await runInboxCron({
      db,
      storage: files.storage,
      now: () => NOW,
      alert: alertDeps(sent),
    });

    expect(result.alert).toEqual({ status: "sent", count: 1 });
    expect(sent).toHaveLength(1);
    // The file stays pending (WhatsApp is not set up here) and is counted so.
    expect(result.media).toEqual({
      looked: 1,
      stored: 0,
      pending: 1,
      failed: 0,
      tooLarge: 0,
    });
    expect(result.retention).toEqual({
      deleted: 1,
      files: 1,
      kept: 0,
      more: false,
    });
    expect(tables.whatsapp_conversations.map((c) => c.id)).toEqual([
      waiting.id,
    ]);
  });

  test("the answer is counts and words: nothing a client wrote, no name, no number", async () => {
    const tables = {
      whatsapp_conversations: [conversation(1)],
      whatsapp_messages: [],
    };
    const { db } = fakeInboxDb(tables, { now: () => NOW });
    const result = await runInboxCron({
      db,
      storage: memoryStorage().storage,
      now: () => NOW,
      alert: alertDeps(),
    });
    const text = JSON.stringify(result);
    expect(text).not.toContain("Cliente 1");
    expect(text).not.toContain("+3460000");
    expect(text).not.toContain("mensaje privado");
  });

  test("a job that throws does not stop the ones after it", async () => {
    const tables = {
      whatsapp_conversations: [
        conversation(1),
        conversation(2, {
          last_message_at: "2025-01-01T00:00:00.000Z",
          unanswered_since: null,
        }),
      ],
      whatsapp_messages: [],
    };
    const made = fakeInboxDb(tables, { now: () => NOW });
    // The look for files throws (not an error answer: the call itself blows up).
    const real = made.db.from.bind(made.db);
    (made.db as { from: unknown }).from = (table: string) => {
      if (table === "whatsapp_messages") throw new Error("boom");
      return real(table);
    };
    const result = await runInboxCron({
      db: made.db,
      storage: memoryStorage().storage,
      now: () => NOW,
      alert: alertDeps(),
    });
    expect(result.alert).toEqual({ status: "sent", count: 1 });
    expect(result.media).toEqual({ status: "error" });
    expect(result.retention).toMatchObject({ deleted: 1 });
  });

  test("the alert comes first: with the centre closed it says so, and the other two still run", async () => {
    const night = new Date("2026-12-07T23:00:00.000Z");
    const tables = {
      whatsapp_conversations: [conversation(1)],
      whatsapp_messages: [],
    };
    const { db } = fakeInboxDb(tables, { now: () => night });
    const result = await runInboxCron({
      db,
      storage: memoryStorage().storage,
      now: () => night,
      alert: alertDeps(),
    });
    expect(result.alert).toEqual({ status: "closed" });
    expect(result.media).toMatchObject({ looked: 0 });
    expect(result.retention).toMatchObject({ deleted: 0 });
  });
});
