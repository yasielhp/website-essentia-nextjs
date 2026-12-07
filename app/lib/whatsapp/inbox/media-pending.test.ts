import { describe, expect, spyOn, test } from "bun:test";
import { fakeInboxDb, uuid, type Row } from "./fake-inbox-db";
import { findPendingMedia, PENDING_BATCH, PENDING_MIN_AGE_MS } from "./media";

/**
 * Which files the cron copies again: the `pending` ones, newest first, not the
 * ones that arrived a moment ago (their own copy may still be running), and
 * never more than a run can carry.
 */

const NOW = new Date("2026-12-07T10:00:00.000Z");
const MIN = 60_000;
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

function row(n: number, state: string | null, createdAgo: number): Row {
  return {
    id: uuid(500 + n),
    conversation_id: uuid(101),
    direction: "in",
    author: "client",
    kind: "image",
    body: null,
    media: state ? { metaMediaId: String(n), state } : null,
    provider_id: `wamid.${n}`,
    status: "received",
    error: null,
    sent_at: ago(createdAgo),
    created_at: ago(createdAgo),
  };
}

function load(
  messages: Row[],
  options: Parameters<typeof fakeInboxDb>[1] = {},
) {
  return fakeInboxDb(
    { whatsapp_conversations: [], whatsapp_messages: messages },
    { now: () => NOW, ...options },
  );
}

describe("the files that are looked at again", () => {
  test("only the pending ones, newest first", async () => {
    const { db } = load([
      row(1, "pending", 60 * MIN),
      row(2, "stored", 60 * MIN),
      row(3, "failed", 60 * MIN),
      row(4, "too_large", 60 * MIN),
      row(5, "pending", 10 * MIN),
      row(6, null, 60 * MIN),
    ]);
    expect(await findPendingMedia(db, NOW)).toEqual([uuid(505), uuid(501)]);
  });

  test("not one that arrived a moment ago: its own copy is probably still running", async () => {
    const { db } = load([
      row(1, "pending", PENDING_MIN_AGE_MS - 1_000),
      row(2, "pending", PENDING_MIN_AGE_MS),
    ]);
    expect(await findPendingMedia(db, NOW)).toEqual([uuid(502)]);
  });

  test("a batch at most, the newest: a file Meta will never give does not starve the ones that can still be had", async () => {
    const many = Array.from({ length: PENDING_BATCH + 10 }, (_, i) =>
      row(i + 1, "pending", (i + 5) * MIN),
    );
    const { db } = load(many);
    const found = await findPendingMedia(db, NOW);
    expect(found).toHaveLength(PENDING_BATCH);
    expect(found[0]).toBe(uuid(501));
    expect(found).not.toContain(uuid(500 + PENDING_BATCH + 10));
  });

  test("a read that fails is nothing to copy, said in the log, and does not throw", async () => {
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    try {
      const { db } = load([row(1, "pending", 60 * MIN)], {
        fail: () => true,
      });
      expect(await findPendingMedia(db, NOW)).toEqual([]);
      expect(quiet.mock.calls.length).toBe(1);
    } finally {
      quiet.mockRestore();
    }
  });
});
