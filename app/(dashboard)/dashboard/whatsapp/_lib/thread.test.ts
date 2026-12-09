import { describe, expect, test } from "bun:test";
import type {
  ConversationSummary,
  MessageView,
} from "@/lib/whatsapp/inbox/types";
import {
  appendConversations,
  deliveryView,
  groupByDay,
  groupItemsByDay,
  isNearBottom,
  markKeyOf,
  neverWrote,
  mergeConversations,
  seenAtOf,
  seenMarkOf,
  threadItems,
  withMessage,
} from "./thread";

const WORDS = { today: "Hoy", yesterday: "Ayer" };

function message(over: Partial<MessageView> = {}): MessageView {
  return {
    id: "m1",
    direction: "in",
    author: "client",
    kind: "text",
    text: "hola",
    media: null,
    status: "received",
    error: null,
    at: "2026-12-10T09:00:00+00:00",
    ...over,
  };
}

function summary(id: string): ConversationSummary {
  return {
    id,
    displayName: id,
    phone: "+34600000000",
    contact: null,
    preview: "",
    lastMessageAt: null,
    lastMessageDirection: null,
    unreadCount: 0,
    unansweredSince: null,
    status: "open",
    window: { open: false, remainingMs: 0 },
  };
}

describe("the ticks", () => {
  test("her messages have none", () => {
    expect(deliveryView(message())).toEqual({
      tick: "none",
      unconfirmed: false,
      reason: null,
    });
  });

  test("what the team sent goes sending, sent, delivered, read", () => {
    for (const status of ["sending", "sent", "delivered", "read"] as const) {
      expect(
        deliveryView(message({ direction: "out", author: "team", status }))
          .tick,
      ).toBe(status);
    }
  });

  test("a failure says why, and one that may have gone out is unconfirmed, without our mark in the reason", () => {
    expect(
      deliveryView(
        message({
          direction: "out",
          status: "failed",
          error: "131026: Message undeliverable",
        }),
      ),
    ).toEqual({
      tick: "failed",
      unconfirmed: false,
      reason: "131026: Message undeliverable",
    });
    expect(
      deliveryView(
        message({
          direction: "out",
          status: "failed",
          error: "[unconfirmed] timeout",
        }),
      ),
    ).toEqual({ tick: "failed", unconfirmed: true, reason: "timeout" });
    expect(
      deliveryView(
        message({ direction: "out", status: "failed", error: "[unconfirmed]" }),
      ),
    ).toEqual({ tick: "failed", unconfirmed: true, reason: null });
    expect(
      deliveryView(
        message({ direction: "out", status: "failed", error: null }),
      ),
    ).toEqual({ tick: "failed", unconfirmed: false, reason: null });
  });

  test("a state nobody knows is read as sent: nothing is shown as failed that was not", () => {
    expect(
      deliveryView(
        message({
          direction: "out",
          status: "received" as MessageView["status"],
        }),
      ).tick,
    ).toBe("sent");
  });
});

describe("the days of the thread", () => {
  const now = Date.parse("2026-12-10T15:00:00Z");

  test("messages group by Canary day, in order, with the heading of each", () => {
    const groups = groupByDay(
      [
        message({ id: "a", at: "2026-12-08T10:00:00+00:00" }),
        message({ id: "b", at: "2026-12-09T10:00:00+00:00" }),
        message({ id: "c", at: "2026-12-09T11:00:00+00:00" }),
        message({ id: "d", at: "2026-12-10T09:00:00+00:00" }),
      ],
      now,
      "es",
      WORDS,
    );
    expect(groups.map((g) => g.day)).toEqual([
      "2026-12-08",
      "2026-12-09",
      "2026-12-10",
    ]);
    expect(groups.map((g) => g.messages.map((m) => m.id))).toEqual([
      ["a"],
      ["b", "c"],
      ["d"],
    ]);
    expect(groups[1]!.heading).toBe("Ayer");
    expect(groups[2]!.heading).toBe("Hoy");
  });

  test("a message whose time cannot be read is kept, under no heading", () => {
    const groups = groupByDay(
      [message({ id: "a", at: "nope" }), message({ id: "b", at: "nope" })],
      now,
      "es",
      WORDS,
    );
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ day: "", heading: "" });
    expect(groups[0]!.messages).toHaveLength(2);
  });

  test("no messages, no groups", () => {
    expect(groupByDay([], now, "es", WORDS)).toEqual([]);
  });
});

describe("a message put into the thread", () => {
  test("added at the end, or replaced where it is: never twice", () => {
    const a = message({ id: "a" });
    const b = message({ id: "b" });
    expect(withMessage([a], b).map((m) => m.id)).toEqual(["a", "b"]);
    const again = withMessage([a, b], { ...a, text: "otra" });
    expect(again.map((m) => m.id)).toEqual(["a", "b"]);
    expect(again[0]!.text).toBe("otra");
  });
});

describe("what may be reported as seen", () => {
  const thread = [
    message({ id: "a", at: "2026-12-10T09:00:00.123456+00:00" }),
    message({
      id: "b",
      direction: "out",
      author: "team",
      at: "2026-12-10T09:05:00+00:00",
    }),
  ];

  test("the time of her newest message, exactly as written", () => {
    expect(seenAtOf({ unreadCount: 2, messages: thread, visible: true })).toBe(
      "2026-12-10T09:00:00.123456+00:00",
    );
  });

  test("her newest by the time it carries, not the last one stored: Meta can deliver one of hers after a later one", () => {
    const outOfOrder = [
      message({ id: "late-sent", at: "2026-12-10T10:00:00+00:00" }),
      // Stored after it, but sent (and so timed) earlier: the server's `last
      // inbound` is the 10:00 one, and reporting 09:59:59 would be refused.
      message({ id: "early-sent", at: "2026-12-10T09:59:59+00:00" }),
    ];
    expect(
      seenAtOf({ unreadCount: 2, messages: outOfOrder, visible: true }),
    ).toBe("2026-12-10T10:00:00+00:00");
  });

  test("a tie goes to the later of the two in the list, and a time that cannot be read ranks last", () => {
    const tie = [
      message({ id: "a", at: "2026-12-10T10:00:00+00:00" }),
      message({ id: "b", at: "2026-12-10T10:00:00.000+00:00" }),
    ];
    expect(seenAtOf({ unreadCount: 1, messages: tie, visible: true })).toBe(
      "2026-12-10T10:00:00.000+00:00",
    );
    const broken = [
      message({ id: "a", at: "2026-12-10T10:00:00+00:00" }),
      message({ id: "b", at: "not a time" }),
    ];
    expect(seenAtOf({ unreadCount: 1, messages: broken, visible: true })).toBe(
      "2026-12-10T10:00:00+00:00",
    );
    // All there is: reported, and the server judges it.
    expect(
      seenAtOf({
        unreadCount: 1,
        messages: [message({ id: "b", at: "not a time" })],
        visible: true,
      }),
    ).toBe("not a time");
  });

  test("a conversation already read but still waiting is reported too: seeing it attends it", () => {
    expect(
      seenAtOf({
        unreadCount: 0,
        waiting: true,
        messages: thread,
        visible: true,
      }),
    ).toBe(thread[0]!.at);
    expect(
      seenAtOf({
        unreadCount: 0,
        waiting: true,
        messages: thread,
        visible: false,
      }),
    ).toBeNull();
  });

  test("nothing when the page is hidden, nothing is unread or nothing of hers is on screen", () => {
    expect(
      seenAtOf({ unreadCount: 2, messages: thread, visible: false }),
    ).toBeNull();
    expect(
      seenAtOf({ unreadCount: 0, messages: thread, visible: true }),
    ).toBeNull();
    expect(
      seenAtOf({ unreadCount: 2, messages: [], visible: true }),
    ).toBeNull();
    expect(
      seenAtOf({ unreadCount: 2, messages: [thread[1]!], visible: true }),
    ).toBeNull();
  });
});

describe("the mark and when it is sent again", () => {
  const C = "conv-1";
  const first = message({ id: "a", at: "2026-12-10T10:00:05+00:00" });

  test("the mark carries the LAST message of hers drawn (store order), beside the newest time", () => {
    const thread = [
      first,
      message({ id: "late", at: "2026-12-10T10:00:02+00:00" }),
      message({ id: "o", direction: "out", author: "team" }),
    ];
    expect(
      seenMarkOf({ unreadCount: 1, messages: thread, visible: true }),
    ).toEqual({ seenAt: first.at, seenMessageId: "late" });
    expect(
      seenMarkOf({ unreadCount: 0, messages: thread, visible: true }),
    ).toBeNull();
  });

  test("a wait renewed by a message whose time is NOT newer gives a new key: the open thread marks it again", () => {
    // Drawn and marked: unread 1, waiting since 10:00:05.
    const before = seenMarkOf({
      unreadCount: 1,
      waiting: true,
      messages: [first],
      visible: true,
    })!;
    const sent = markKeyOf(C, before, {
      unreadCount: 1,
      unansweredSince: first.at,
    });
    // Then Meta delivers one of hers sent at 10:00:02: the newest time on
    // screen is still 10:00:05, but she waits again.
    const late = message({ id: "late", at: "2026-12-10T10:00:02+00:00" });
    const after = seenMarkOf({
      unreadCount: 1,
      waiting: true,
      messages: [first, late],
      visible: true,
    })!;
    expect(after.seenAt).toBe(before.seenAt);
    expect(
      markKeyOf(C, after, { unreadCount: 1, unansweredSince: late.at }),
    ).not.toBe(sent);
    // Even with the same message drawn, a wait that changed is a new key.
    expect(
      markKeyOf(C, before, { unreadCount: 1, unansweredSince: late.at }),
    ).not.toBe(sent);
  });

  test("the same thread in the same state is the same key: one mark, not one per render", () => {
    const mark = seenMarkOf({
      unreadCount: 2,
      messages: [first],
      visible: true,
    })!;
    const wait = { unreadCount: 2, unansweredSince: first.at };
    expect(markKeyOf(C, mark, wait)).toBe(
      markKeyOf(C, { ...mark }, { ...wait }),
    );
    expect(markKeyOf("other", mark, wait)).not.toBe(markKeyOf(C, mark, wait));
  });
});

describe("scrolling", () => {
  test("near the end is within the threshold of it", () => {
    expect(
      isNearBottom({ scrollTop: 920, clientHeight: 400, scrollHeight: 1400 }),
    ).toBe(true);
    expect(
      isNearBottom({ scrollTop: 800, clientHeight: 400, scrollHeight: 1400 }),
    ).toBe(false);
    expect(
      isNearBottom({ scrollTop: 0, clientHeight: 400, scrollHeight: 300 }),
    ).toBe(true);
  });
});

describe("the list put together", () => {
  test("the first page as read, then the loaded rest that it does not already hold", () => {
    const merged = mergeConversations(
      [summary("c"), summary("a")],
      [summary("a"), summary("b"), summary("z")],
    );
    expect(merged.map((c) => c.id)).toEqual(["c", "a", "b", "z"]);
  });

  test("a page loaded further down is added once", () => {
    const list = appendConversations(
      [summary("a")],
      [summary("a"), summary("b")],
    );
    expect(list.map((c) => c.id)).toEqual(["a", "b"]);
  });
});

describe("whether she has ever written", () => {
  const hers = message({ id: "h" });
  const ours = message({ id: "o", direction: "out", author: "team" });

  test("never, only when nothing of hers is there and nothing earlier was left out", () => {
    expect(neverWrote([], false)).toBe(true);
    expect(neverWrote([ours], false)).toBe(true);
    expect(neverWrote([hers, ours], false)).toBe(false);
  });

  test("a thread cut short says nothing: she may have written in the part that is not shown", () => {
    expect(neverWrote([ours], true)).toBe(false);
    expect(neverWrote([], true)).toBe(false);
  });
});

describe("the thread's items", () => {
  const message = (id: string, at: string): MessageView => ({
    id,
    direction: "in",
    author: "client",
    kind: "text",
    text: id,
    media: null,
    status: "received",
    error: null,
    at,
  });

  test("only her and the team's messages, in the order they came in, grouped by day", () => {
    const items = threadItems([
      message("m2", "2026-12-09T10:00:00Z"),
      message("m1", "2026-12-09T09:00:00Z"),
      message("m3", "2026-12-10T09:00:00Z"),
    ]);
    expect(items.map((item) => item.message.id)).toEqual(["m2", "m1", "m3"]);
    expect(items.every((item) => item.type === "message")).toBe(true);
    const groups = groupItemsByDay(
      items,
      Date.parse("2026-12-10T12:00:00Z"),
      "es",
      WORDS,
    );
    expect(groups.map((g) => g.items.map((i) => i.message.id))).toEqual([
      ["m2", "m1"],
      ["m3"],
    ]);
  });
});
