import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { WHATSAPP_MEDIA_BUCKET as BUCKET } from "./bucket";
import { fakeInboxDb, uuid, type Row } from "./fake-inbox-db";
import { memoryStorage } from "./fake-storage";
import {
  purgeExpiredConversations,
  retentionCutoff,
  RETENTION_BATCH,
} from "./retention";

/**
 * The retention: what the centre keeps of what clients wrote on WhatsApp is 12
 * months from the LAST message of the conversation. Past that the conversation,
 * its messages and its files are deleted for good. What matters: nothing that
 * is not old goes, the files go FIRST and a failure there keeps the rows (so
 * the next run can try again), a client who wrote again in between keeps her
 * conversation, and one run is bounded.
 */

const NOW = new Date("2026-12-07T10:00:00.000Z");
const DAY = 86_400_000;
let quiet: ReturnType<typeof spyOn> | undefined;

let tables: { whatsapp_conversations: Row[]; whatsapp_messages: Row[] };

function conversation(n: number, lastMessageAt: string | null): Row {
  return {
    id: uuid(100 + n),
    phone: `+3460000${String(1000 + n)}`,
    contact_id: null,
    profile_name: `Cliente ${n}`,
    status: "open",
    handler: "team",
    last_inbound_at: lastMessageAt,
    last_message_at: lastMessageAt,
    last_message_preview: "secreto médico",
    last_message_direction: "in",
    unread_count: 0,
    unanswered_since: null,
    alerted_at: null,
    created_at: lastMessageAt ?? NOW.toISOString(),
    updated_at: lastMessageAt ?? NOW.toISOString(),
  };
}

function message(n: number, conversationId: string): Row {
  return {
    id: uuid(500 + n),
    conversation_id: conversationId,
    direction: "in",
    author: "client",
    kind: "image",
    body: null,
    provider_id: `wamid.${n}`,
    status: "received",
    created_at: NOW.toISOString(),
  };
}

const OLD = "2025-11-01T10:00:00.000Z";
const RECENT = "2026-12-01T10:00:00.000Z";

function load(
  conversations: Row[],
  messages: Row[] = [],
  options: Parameters<typeof fakeInboxDb>[1] = {},
) {
  tables = {
    whatsapp_conversations: conversations,
    whatsapp_messages: messages,
  };
  return fakeInboxDb(tables, { now: () => NOW, ...options });
}

beforeEach(() => {
  quiet = spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => quiet?.mockRestore());

describe("the cutoff: twelve months back", () => {
  test("the same day and hour a year before", () => {
    expect(retentionCutoff(NOW).toISOString()).toBe("2025-12-07T10:00:00.000Z");
  });

  test("a leap day lands on the last day of February, never in March", () => {
    expect(
      retentionCutoff(new Date("2028-02-29T12:00:00.000Z")).toISOString(),
    ).toBe("2027-02-28T12:00:00.000Z");
  });

  test("across the new year, and for another number of months", () => {
    expect(
      retentionCutoff(new Date("2026-01-15T00:00:00.000Z")).toISOString(),
    ).toBe("2025-01-15T00:00:00.000Z");
    expect(
      retentionCutoff(new Date("2026-03-31T00:00:00.000Z"), 1).toISOString(),
    ).toBe("2026-02-28T00:00:00.000Z");
    expect(
      retentionCutoff(new Date("2026-01-31T00:00:00.000Z"), 2).toISOString(),
    ).toBe("2025-11-30T00:00:00.000Z");
  });

  test("a day short of twelve months is not old, a day over is", () => {
    const cutoff = retentionCutoff(NOW).getTime();
    expect(NOW.getTime() - (cutoff + DAY)).toBeLessThan(366 * DAY);
    expect(NOW.getTime() - (cutoff - DAY)).toBeGreaterThan(365 * DAY);
  });
});

describe("what is deleted", () => {
  test("a conversation 12 months past its last message goes, with its messages and its files; the recent one stays whole", async () => {
    const old = conversation(1, OLD);
    const recent = conversation(2, RECENT);
    const { db } = load(
      [old, recent],
      [
        message(1, old.id as string),
        message(2, old.id as string),
        message(3, recent.id as string),
      ],
    );
    const files = memoryStorage({
      [BUCKET]: [
        `${old.id}/${uuid(501)}.jpg`,
        `${old.id}/${uuid(502)}.ogg`,
        `${recent.id}/${uuid(503)}.jpg`,
      ],
    });

    const outcome = await purgeExpiredConversations(db, files.storage, {
      now: () => NOW,
    });

    expect(outcome).toEqual({ deleted: 1, files: 2, kept: 0, more: false });
    expect(tables.whatsapp_conversations.map((c) => c.id)).toEqual([recent.id]);
    expect(tables.whatsapp_messages.map((m) => m.id)).toEqual([uuid(503)]);
    expect(files.paths(BUCKET)).toEqual([`${recent.id}/${uuid(503)}.jpg`]);
  });

  test("exactly on the cutoff is not old: the conversation is kept until it is past it", async () => {
    const edge = conversation(1, retentionCutoff(NOW).toISOString());
    const { db } = load([edge]);
    const outcome = await purgeExpiredConversations(
      db,
      memoryStorage().storage,
      {
        now: () => NOW,
      },
    );
    expect(outcome.deleted).toBe(0);
    expect(tables.whatsapp_conversations).toHaveLength(1);
  });

  test("a conversation with no last message is left alone: there is nothing to count from", async () => {
    const { db } = load([conversation(1, null)]);
    const outcome = await purgeExpiredConversations(
      db,
      memoryStorage().storage,
      {
        now: () => NOW,
      },
    );
    expect(outcome.deleted).toBe(0);
    expect(tables.whatsapp_conversations).toHaveLength(1);
  });

  test("a folder with more files than a page is emptied whole", async () => {
    const old = conversation(1, OLD);
    const { db } = load([old]);
    const paths = Array.from(
      { length: 250 },
      (_, i) => `${old.id}/${uuid(1000 + i)}.jpg`,
    );
    const files = memoryStorage({ [BUCKET]: paths });
    const outcome = await purgeExpiredConversations(db, files.storage, {
      now: () => NOW,
    });
    expect(outcome).toMatchObject({ deleted: 1, files: 250 });
    expect(files.paths(BUCKET)).toEqual([]);
    // Removed in requests of a size a request can carry.
    const removals = files.calls.filter((c) => c.op === "remove");
    expect(
      Math.max(...removals.map((c) => (c.args as string[]).length)),
    ).toBeLessThanOrEqual(100);
  });

  test("a file that was uploaded but never recorded in a message goes too: the FOLDER is listed, not the rows", async () => {
    const old = conversation(1, OLD);
    const { db } = load([old], []);
    const files = memoryStorage({ [BUCKET]: [`${old.id}/${uuid(900)}.jpg`] });
    await purgeExpiredConversations(db, files.storage, { now: () => NOW });
    expect(files.paths(BUCKET)).toEqual([]);
  });

  test("the oldest first", async () => {
    const a = conversation(1, "2025-06-01T00:00:00.000Z");
    const b = conversation(2, "2025-01-01T00:00:00.000Z");
    const { db } = load([a, b]);
    const files = memoryStorage({
      [BUCKET]: [`${a.id}/x.jpg`, `${b.id}/y.jpg`],
    });
    await purgeExpiredConversations(db, files.storage, {
      now: () => NOW,
      batch: 1,
    });
    expect(tables.whatsapp_conversations.map((c) => c.id)).toEqual([a.id]);
  });
});

describe("a failure keeps what could not be removed", () => {
  test("files that cannot be removed keep their conversation, so the next run tries again", async () => {
    const old = conversation(1, OLD);
    const { db } = load([old], [message(1, old.id as string)]);
    const path = `${old.id}/${uuid(501)}.jpg`;
    let broken = true;
    const files = memoryStorage(
      { [BUCKET]: [path] },
      { failRemove: () => broken },
    );

    const first = await purgeExpiredConversations(db, files.storage, {
      now: () => NOW,
    });
    expect(first).toMatchObject({ deleted: 0, kept: 1 });
    expect(tables.whatsapp_conversations).toHaveLength(1);
    expect(tables.whatsapp_messages).toHaveLength(1);
    expect(files.paths(BUCKET)).toEqual([path]);

    broken = false;
    const second = await purgeExpiredConversations(db, files.storage, {
      now: () => NOW,
    });
    expect(second).toMatchObject({ deleted: 1, kept: 0 });
    expect(tables.whatsapp_conversations).toHaveLength(0);
    expect(files.paths(BUCKET)).toEqual([]);
  });

  test("a folder that cannot be listed is kept, and the others still go", async () => {
    const stuck = conversation(1, OLD);
    const fine = conversation(2, OLD);
    const { db } = load([stuck, fine]);
    const files = memoryStorage(
      { [BUCKET]: [`${stuck.id}/a.jpg`, `${fine.id}/b.jpg`] },
      { failList: (folder) => folder === stuck.id },
    );
    const outcome = await purgeExpiredConversations(db, files.storage, {
      now: () => NOW,
    });
    expect(outcome).toMatchObject({ deleted: 1, kept: 1 });
    expect(tables.whatsapp_conversations.map((c) => c.id)).toEqual([stuck.id]);
    expect(files.paths(BUCKET)).toEqual([`${stuck.id}/a.jpg`]);
  });

  test("a row that cannot be deleted is kept, said in the log", async () => {
    const old = conversation(1, OLD);
    const { db } = load([old], [], {
      fail: ({ kind }) => kind === "delete",
    });
    const outcome = await purgeExpiredConversations(
      db,
      memoryStorage().storage,
      {
        now: () => NOW,
      },
    );
    expect(outcome).toMatchObject({ deleted: 0, kept: 1 });
    expect(tables.whatsapp_conversations).toHaveLength(1);
    expect(quiet?.mock.calls.length).toBeGreaterThan(0);
  });

  test("a database that cannot be read is a run that did nothing, and does not throw", async () => {
    const { db } = load([conversation(1, OLD)], [], {
      fail: ({ kind }) => kind === "select",
    });
    const files = memoryStorage();
    expect(
      await purgeExpiredConversations(db, files.storage, { now: () => NOW }),
    ).toEqual({ deleted: 0, files: 0, kept: 0, more: false });
    expect(files.calls).toEqual([]);
  });
});

describe("a client who wrote again in the meantime keeps her conversation", () => {
  test("the deletion carries the condition that chose it", async () => {
    const old = conversation(1, OLD);
    const { db } = load([old], [message(1, old.id as string)], {
      // Between the choice and the deletion she writes.
      beforeUpdate: (table) => {
        if (table === "whatsapp_conversations") {
          old.last_message_at = NOW.toISOString();
        }
      },
    });
    const outcome = await purgeExpiredConversations(
      db,
      memoryStorage().storage,
      {
        now: () => NOW,
      },
    );
    expect(outcome.deleted).toBe(0);
    expect(tables.whatsapp_conversations).toHaveLength(1);
    expect(tables.whatsapp_messages).toHaveLength(1);
  });
});

describe("one run is bounded", () => {
  test("at most a batch: the rest are the next run's, and it says there is more", async () => {
    const many = Array.from({ length: RETENTION_BATCH + 5 }, (_, i) =>
      conversation(i + 1, OLD),
    );
    const { db } = load(many);
    const outcome = await purgeExpiredConversations(
      db,
      memoryStorage().storage,
      {
        now: () => NOW,
      },
    );
    expect(outcome).toMatchObject({ deleted: RETENTION_BATCH, more: true });
    expect(tables.whatsapp_conversations).toHaveLength(5);
  });

  test("a run whose time is up starts no new conversation", async () => {
    const { db } = load([conversation(1, OLD), conversation(2, OLD)]);
    let tick = 0;
    const outcome = await purgeExpiredConversations(
      db,
      memoryStorage().storage,
      {
        // Each look at the clock is a minute later.
        now: () => new Date(NOW.getTime() + tick++ * 60_000),
        budgetMs: 90_000,
      },
    );
    expect(outcome.deleted).toBeLessThan(2);
    expect(outcome.more).toBe(true);
    expect(tables.whatsapp_conversations.length).toBeGreaterThan(0);
  });
});

describe("what the log carries", () => {
  test("ids and counts: never a name, a number or a message", async () => {
    const old = conversation(1, OLD);
    const { db } = load([old], [], { fail: ({ kind }) => kind === "delete" });
    await purgeExpiredConversations(
      db,
      memoryStorage({}, { failList: () => true }).storage,
      {
        now: () => NOW,
      },
    );
    await purgeExpiredConversations(db, memoryStorage().storage, {
      now: () => NOW,
    });
    const logged = JSON.stringify(quiet?.mock.calls);
    expect(logged).not.toContain("Cliente 1");
    expect(logged).not.toContain("+34600001001");
    expect(logged).not.toContain("secreto médico");
  });
});
