import { describe, expect, spyOn, test } from "bun:test";
import type { TextSend, TextSendResult } from "@/lib/whatsapp/client";
import { fakeInboxDb, uuid, type Row } from "./fake-inbox-db";
import { recordInboundPayload } from "./store";
import {
  scheduleWelcomes,
  sendWelcome,
  welcomeWithin,
  type WelcomeOutcome,
} from "./welcome";
import {
  WELCOME_AFTER_SILENCE_DAYS,
  type WelcomeCandidate,
  type WelcomeSetting,
} from "./welcome-rules";

/**
 * The automatic welcome, run for real with the database replaced
 * (`fake-inbox-db.ts`) and Meta replaced by a recorder. What matters, in this
 * order: it is sent ONCE (a burst, two webhooks at the same instant, a repeat);
 * NEVER to a number that said STOP or BAJA, nor for a message that is not
 * somebody writing; only in the language it has a text for; and it is NOT an
 * answer: the unread mark, the wait, the alert and the list line stay as the
 * client's message left them. A refusal gives the claim back; an unknown
 * outcome keeps it.
 */

const NOW = new Date("2026-12-07T10:00:00.000Z");
const PHONE = "+34600112233";
const SETTING: WelcomeSetting = {
  enabled: true,
  es: "Hola, gracias por escribir a Essentia.",
  en: "Hello, thank you for writing to Essentia.",
};
const DAY = 24 * 60 * 60 * 1000;
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

type World = {
  tables: {
    whatsapp_conversations: Row[];
    whatsapp_messages: Row[];
    contacts: Row[];
    whatsapp_suppressed_phones: Row[];
    app_settings: Row[];
  };
  db: ReturnType<typeof fakeInboxDb>["db"];
  sent: TextSend[];
  /** What Meta answers to the next sends; empty means accepted. */
  answers: TextSendResult[];
  deps: {
    sendText: (send: TextSend) => Promise<TextSendResult>;
    isConfigured: () => boolean;
    clock: () => Date;
  };
  configured: { on: boolean };
};

/**
 * A conversation of `PHONE` with one message of hers (the one being
 * welcomed), `before` messages older than it, and what the tests ask for.
 */
function world(
  options: {
    conversation?: Row;
    before?: Row[];
    contacts?: Row[];
    suppressed?: string[];
    contactId?: string | null;
  } = {},
): World & { candidate: WelcomeCandidate } {
  const conversationId = uuid(1);
  const messageId = uuid(2);
  const tables = {
    whatsapp_conversations: [
      {
        id: conversationId,
        phone: PHONE,
        contact_id: options.contactId ?? null,
        profile_name: null,
        status: "open",
        handler: "team",
        last_inbound_at: ago(1000),
        last_message_at: ago(1000),
        last_message_preview: "Hola",
        last_message_direction: "in",
        unread_count: 1,
        unanswered_since: ago(1000),
        alerted_at: null,
        welcomed_at: null,
        created_at: ago(DAY),
        updated_at: ago(1000),
        ...options.conversation,
      },
    ] as Row[],
    whatsapp_messages: [
      ...(options.before ?? []).map((row, index) => ({
        id: uuid(100 + index),
        conversation_id: conversationId,
        kind: "text",
        direction: "in",
        author: "client",
        status: "received",
        body: "before",
        ...row,
      })),
      {
        id: messageId,
        conversation_id: conversationId,
        direction: "in",
        author: "client",
        kind: "text",
        body: "Hola",
        status: "received",
        created_at: ago(1000),
      },
    ] as Row[],
    contacts: (options.contacts ?? []) as Row[],
    whatsapp_suppressed_phones: (options.suppressed ?? []).map((phone) => ({
      phone,
      reason: "stop",
      created_at: ago(DAY),
    })) as Row[],
    app_settings: [] as Row[],
  };
  const { db } = fakeInboxDb(tables, { now: () => NOW });
  const sent: TextSend[] = [];
  const answers: TextSendResult[] = [];
  const configured = { on: true };
  return {
    tables,
    db,
    sent,
    answers,
    configured,
    deps: {
      sendText: async (send) => {
        sent.push(send);
        return (
          answers.shift() ?? {
            status: "sent",
            providerId: `wamid.W${sent.length}`,
          }
        );
      },
      isConfigured: () => configured.on,
      clock: () => NOW,
    },
    candidate: {
      conversationId,
      messageId,
      phone: PHONE,
      contactId: options.contactId ?? null,
      kind: "text",
      body: "Hola",
    },
  };
}

const run = (
  w: World & { candidate: WelcomeCandidate },
  setting: WelcomeSetting = SETTING,
  candidate: WelcomeCandidate = w.candidate,
): Promise<WelcomeOutcome> => sendWelcome(w.db, candidate, setting, w.deps);

const welcomes = (w: World) =>
  w.tables.whatsapp_messages.filter((row) => row.author === "system");

describe("the first message of a number", () => {
  test("is welcomed once, in Spanish, as a system message that Meta accepted", async () => {
    const w = world();
    expect(await run(w)).toBe("sent");
    expect(w.sent).toEqual([{ to: PHONE, body: SETTING.es }]);
    expect(welcomes(w)).toHaveLength(1);
    expect(welcomes(w)[0]).toMatchObject({
      direction: "out",
      author: "system",
      kind: "text",
      body: SETTING.es,
      status: "sent",
      provider_id: "wamid.W1",
    });
    expect(w.tables.whatsapp_conversations[0]!.welcomed_at).toBe(
      NOW.toISOString(),
    );
  });

  test("is NOT an answer: the unread mark, the wait, the alert and the list line stay as her message left them", async () => {
    const w = world();
    const before = { ...w.tables.whatsapp_conversations[0]! };
    await run(w);
    const after = w.tables.whatsapp_conversations[0]!;
    for (const column of [
      "unread_count",
      "unanswered_since",
      "alerted_at",
      "last_message_at",
      "last_message_preview",
      "last_message_direction",
      "last_inbound_at",
      "status",
      "updated_at",
    ]) {
      expect({ column, value: after[column] }).toEqual({
        column,
        value: before[column],
      });
    }
  });

  test("a second delivery, or a second call, sends nothing more", async () => {
    const w = world();
    expect(await run(w)).toBe("sent");
    expect(await run(w)).toBe("recent");
    expect(w.sent).toHaveLength(1);
  });

  test("two webhooks that see the same history at the same instant: both pass every check and only one claim lands", async () => {
    // Both messages are stored at the very same instant, so neither is before
    // the other and the silence rule lets both through: only the claim (one
    // compare-and-set on `welcomed_at`) can tell them apart.
    const w = world();
    const second: WelcomeCandidate = { ...w.candidate, messageId: uuid(3) };
    w.tables.whatsapp_messages.push({
      id: second.messageId,
      conversation_id: w.candidate.conversationId,
      direction: "in",
      author: "client",
      kind: "text",
      body: "Otra",
      status: "received",
      created_at: w.tables.whatsapp_messages[0]!.created_at,
    });
    const outcomes = await Promise.all([run(w), run(w, SETTING, second)]);
    expect([...outcomes].sort()).toEqual(["claimed_elsewhere", "sent"]);
    expect(w.sent).toHaveLength(1);
    expect(welcomes(w)).toHaveLength(1);
    expect(w.tables.whatsapp_conversations[0]!.welcomed_at).toBe(
      NOW.toISOString(),
    );
  });

  test("a second message a heartbeat later is not welcomed: the first is before it", async () => {
    const w = world();
    const second: WelcomeCandidate = { ...w.candidate, messageId: uuid(3) };
    w.tables.whatsapp_messages.push({
      id: second.messageId,
      conversation_id: w.candidate.conversationId,
      direction: "in",
      author: "client",
      kind: "text",
      body: "Otra",
      status: "received",
      created_at: ago(900),
    });
    expect(await run(w)).toBe("sent");
    expect(await run(w, SETTING, second)).toBe("recent");
    expect(w.sent).toHaveLength(1);
  });

  test("the second message of a burst is not welcomed: the first one is before it", async () => {
    const w = world();
    w.tables.whatsapp_messages.unshift({
      id: uuid(50),
      conversation_id: w.candidate.conversationId,
      direction: "in",
      author: "client",
      kind: "text",
      body: "first",
      status: "received",
      created_at: ago(2000),
    });
    expect(await run(w)).toBe("recent");
    expect(w.sent).toEqual([]);
  });

  test("a number whose contact prefers English gets the English text", async () => {
    const w = world({
      contactId: "c-1",
      contacts: [
        {
          id: "c-1",
          phone: "600112233",
          preferred_language: "en",
          whatsapp_opted_out_at: null,
        },
      ],
    });
    expect(await run(w)).toBe("sent");
    expect(w.sent[0]!.body).toBe(SETTING.en);
  });

  test("a contact with no language, or no contact at all, is welcomed in Spanish", async () => {
    const w = world({
      contactId: "c-1",
      contacts: [
        {
          id: "c-1",
          phone: "600112233",
          preferred_language: null,
          whatsapp_opted_out_at: null,
        },
      ],
    });
    expect(await run(w)).toBe("sent");
    expect(w.sent[0]!.body).toBe(SETTING.es);
  });
});

describe("what sends nothing", () => {
  test("a switch that is off", async () => {
    const w = world();
    expect(await run(w, { ...SETTING, enabled: false })).toBe("off");
    expect(w.sent).toEqual([]);
    expect(
      w.tables.whatsapp_messages.filter((r) => r.author === "system"),
    ).toEqual([]);
  });

  test("a language with no text: never the other language's text", async () => {
    const english = world({
      contactId: "c-1",
      contacts: [
        {
          id: "c-1",
          phone: "600112233",
          preferred_language: "en",
          whatsapp_opted_out_at: null,
        },
      ],
    });
    expect(await run(english, { ...SETTING, en: "" })).toBe("no_text");
    expect(english.sent).toEqual([]);

    const spanish = world();
    expect(await run(spanish, { ...SETTING, es: "   " })).toBe("no_text");
    expect(spanish.sent).toEqual([]);
  });

  test("a reaction, a button reply, a list reply and a message nobody can read", async () => {
    for (const kind of ["reaction", "button", "interactive", "unsupported"]) {
      const w = world();
      expect(await run(w, SETTING, { ...w.candidate, kind })).toBe(
        "not_welcomable",
      );
      expect(w.sent).toEqual([]);
    }
  });

  test("a STOP or a BAJA, even when the list could not record it", async () => {
    for (const body of ["BAJA", "stop", " Stop "]) {
      const w = world();
      expect(await run(w, SETTING, { ...w.candidate, body })).toBe(
        "not_welcomable",
      );
      expect(w.sent).toEqual([]);
    }
  });

  test("a number on the STOP list, however it was written there", async () => {
    const w = world({ suppressed: [PHONE] });
    expect(await run(w)).toBe("opted_out");
    expect(w.sent).toEqual([]);
    expect(w.tables.whatsapp_conversations[0]!.welcomed_at).toBeNull();
  });

  test("a contact that opted out", async () => {
    const w = world({
      contactId: "c-1",
      contacts: [
        {
          id: "c-1",
          phone: "600112233",
          preferred_language: "es",
          whatsapp_opted_out_at: ago(DAY),
        },
      ],
    });
    expect(await run(w)).toBe("opted_out");
    expect(w.sent).toEqual([]);
  });

  test("a STOP list that cannot be read: nothing is sent on a list nobody could read", async () => {
    const w = world();
    delete (w.tables as Record<string, unknown>).whatsapp_suppressed_phones;
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    expect(await run(w)).toBe("failed");
    quiet.mockRestore();
    expect(w.sent).toEqual([]);
  });

  test("a conversation the assistant would own", async () => {
    const w = world({ conversation: { handler: "agent" } });
    expect(await run(w)).toBe("not_welcomable");
    expect(w.sent).toEqual([]);
  });

  test("WhatsApp not configured: nothing is written either", async () => {
    const w = world();
    w.configured.on = false;
    expect(await run(w)).toBe("not_configured");
    expect(w.sent).toEqual([]);
    expect(welcomes(w)).toEqual([]);
    expect(w.tables.whatsapp_conversations[0]!.welcomed_at).toBeNull();
  });

  test("a number that cannot be written to at all", async () => {
    const w = world();
    expect(
      await run(w, SETTING, { ...w.candidate, phone: "not a number" }),
    ).toBe("not_welcomable");
    expect(w.sent).toEqual([]);
  });
});

describe("the silence", () => {
  test("a conversation that spoke two days ago, by either side, is not welcomed again", async () => {
    for (const row of [
      { created_at: ago(2 * DAY), direction: "in", author: "client" },
      { created_at: ago(2 * DAY), direction: "out", author: "team" },
    ]) {
      const w = world({ before: [row] });
      expect(await run(w)).toBe("recent");
      expect(w.sent).toEqual([]);
    }
  });

  test(`after ${WELCOME_AFTER_SILENCE_DAYS} days with nothing it is welcomed again`, async () => {
    const w = world({
      before: [{ created_at: ago((WELCOME_AFTER_SILENCE_DAYS + 1) * DAY) }],
      conversation: {
        welcomed_at: ago((WELCOME_AFTER_SILENCE_DAYS + 1) * DAY),
      },
    });
    expect(await run(w)).toBe("sent");
    expect(w.sent).toHaveLength(1);
    expect(w.tables.whatsapp_conversations[0]!.welcomed_at).toBe(
      NOW.toISOString(),
    );
  });

  test("exactly at the limit it is still the same conversation", async () => {
    const w = world({
      before: [{ created_at: ago(WELCOME_AFTER_SILENCE_DAYS * DAY) }],
    });
    // Not LONGER than the limit: the cutoff is exclusive.
    expect(await run(w)).toBe("recent");
  });

  test("a welcome sent two days ago holds even if everything else looks old", async () => {
    const w = world({
      before: [{ created_at: ago(90 * DAY) }],
      conversation: { welcomed_at: ago(2 * DAY) },
    });
    expect(await run(w)).toBe("recent");
    expect(w.sent).toEqual([]);
  });

  test("a reaction long ago and nothing else still counts as a first message", async () => {
    const w = world({
      before: [{ created_at: ago(1500), kind: "reaction" }],
    });
    expect(await run(w)).toBe("sent");
  });
});

describe("what Meta answers", () => {
  test("a refusal closes the row as failed and gives the claim back, so welcomed_at tells the truth: no welcome went out", async () => {
    const w = world();
    w.answers.push({ status: "failed", error: "Invalid parameter", code: 100 });
    expect(await run(w)).toBe("failed");
    expect(welcomes(w)[0]).toMatchObject({
      status: "failed",
      error: "100: Invalid parameter",
    });
    expect(w.tables.whatsapp_conversations[0]!.welcomed_at).toBeNull();
    // A later message of hers is no longer the first of the conversation, so
    // a refusal is not retried by itself: the team answers by hand.
    const later: WelcomeCandidate = { ...w.candidate, messageId: uuid(4) };
    w.tables.whatsapp_messages.push({
      id: later.messageId,
      conversation_id: w.candidate.conversationId,
      direction: "in",
      author: "client",
      kind: "text",
      body: "¿Hola?",
      status: "received",
      created_at: ago(500),
    });
    expect(await run(w, SETTING, later)).toBe("recent");
    expect(w.sent).toHaveLength(1);
  });

  test("an answer that proves nothing (a timeout) is marked unconfirmed, keeps the claim and is never sent again by itself", async () => {
    const w = world();
    w.answers.push({
      status: "failed",
      error: "no answer",
      ambiguous: true,
    } as TextSendResult);
    expect(await run(w)).toBe("unconfirmed");
    expect(welcomes(w)[0]!.status).toBe("failed");
    expect(String(welcomes(w)[0]!.error)).toMatch(/^\[unconfirmed\]/);
    expect(w.tables.whatsapp_conversations[0]!.welcomed_at).toBe(
      NOW.toISOString(),
    );
    expect(await run(w)).toBe("recent");
    expect(w.sent).toHaveLength(1);
  });

  test("a sender that throws is unconfirmed too, never retried", async () => {
    const w = world();
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const outcome = await sendWelcome(w.db, w.candidate, SETTING, {
      ...w.deps,
      sendText: async () => {
        throw new Error("socket");
      },
    });
    quiet.mockRestore();
    expect(outcome).toBe("unconfirmed");
    expect(w.tables.whatsapp_conversations[0]!.welcomed_at).toBe(
      NOW.toISOString(),
    );
  });

  test("the claim is not given back over somebody else's newer claim", async () => {
    const w = world();
    w.answers.push({ status: "failed", error: "Invalid parameter", code: 100 });
    const racing = w.deps.sendText;
    w.deps.sendText = async (send) => {
      // Another claim lands while Meta is being asked.
      w.tables.whatsapp_conversations[0]!.welcomed_at = ago(5);
      return racing(send);
    };
    expect(await run(w)).toBe("failed");
    expect(w.tables.whatsapp_conversations[0]!.welcomed_at).toBe(ago(5));
  });
});

describe("the database", () => {
  test("a conversation table without the column (the migration not applied): nothing is sent", async () => {
    const w = world();
    // The fake knows the column; make it refuse the one the code asks for.
    const refusing = fakeInboxDb(w.tables, {
      now: () => NOW,
      fail: ({ table, kind }) =>
        table === "whatsapp_conversations" && kind === "update",
    }).db;
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const outcome = await sendWelcome(refusing, w.candidate, SETTING, w.deps);
    quiet.mockRestore();
    expect(outcome).toBe("failed");
    expect(w.sent).toEqual([]);
    expect(welcomes(w)).toEqual([]);
  });

  test("a message row that cannot be written gives the claim back and sends nothing", async () => {
    const w = world();
    const refusing = fakeInboxDb(w.tables, {
      now: () => NOW,
      fail: ({ table, kind }) =>
        table === "whatsapp_messages" && kind === "insert",
    }).db;
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const outcome = await sendWelcome(refusing, w.candidate, SETTING, w.deps);
    quiet.mockRestore();
    expect(outcome).toBe("failed");
    expect(w.sent).toEqual([]);
    expect(w.tables.whatsapp_conversations[0]!.welcomed_at).toBeNull();
  });
});

describe("a payload, from the store to the welcome", () => {
  const SAVED = (setting: WelcomeSetting): Row => ({
    key: "whatsapp_welcome",
    value: setting,
  });
  const payload = (messages: unknown[]) => [
    {
      messages,
      contacts: [{ wa_id: "34600112233", profile: { name: "Ana" } }],
    },
  ];
  const text = (
    id: string,
    body: string,
    at: string,
    from = "34600112233",
  ) => ({
    id,
    from,
    type: "text",
    text: { body },
    timestamp: String(Date.parse(at) / 1000),
  });

  function empty() {
    const tables = {
      whatsapp_conversations: [] as Row[],
      whatsapp_messages: [] as Row[],
      contacts: [] as Row[],
      whatsapp_suppressed_phones: [] as Row[],
      app_settings: [] as Row[],
    };
    const made = fakeInboxDb(tables, { now: () => NOW });
    return { tables, ...made };
  }

  test("switched off (the default): nothing is read of the conversation and nothing is sent", async () => {
    const { tables, db } = empty();
    const sent: TextSend[] = [];
    const summary = await recordInboundPayload(
      db,
      payload([text("wamid.1", "Hola", "2026-12-07T09:59:00.000Z")]),
    );
    await scheduleWelcomes(db, summary.welcomeCandidates, {
      sendText: async (s) => (
        sent.push(s),
        { status: "sent", providerId: "x" }
      ),
      isConfigured: () => true,
      clock: () => NOW,
    });
    expect(sent).toEqual([]);
    expect(
      tables.whatsapp_messages.filter((r) => r.author === "system"),
    ).toEqual([]);
  });

  test("switched on: the first message of a new number is welcomed once, a burst once, and its second message not at all", async () => {
    const { tables, db } = empty();
    tables.app_settings.push(SAVED(SETTING));
    const sent: TextSend[] = [];
    const deps = {
      sendText: async (s: TextSend): Promise<TextSendResult> => (
        sent.push(s),
        { status: "sent", providerId: `wamid.W${sent.length}` }
      ),
      isConfigured: () => true,
      clock: () => NOW,
    };
    const summary = await recordInboundPayload(
      db,
      payload([
        text("wamid.1", "Hola", "2026-12-07T09:59:00.000Z"),
        text("wamid.2", "¿Hay hueco mañana?", "2026-12-07T09:59:05.000Z"),
      ]),
    );
    // One candidate per conversation in a payload.
    expect(summary.welcomeCandidates).toHaveLength(1);
    expect(summary.welcomeCandidates[0]!.messageId).toBe(
      tables.whatsapp_messages[0]!.id as string,
    );
    await scheduleWelcomes(db, summary.welcomeCandidates, deps);
    expect(sent).toEqual([{ to: PHONE, body: SETTING.es }]);

    // Meta delivers the same payload again: nothing is stored twice, so there
    // is nothing to welcome.
    const again = await recordInboundPayload(
      db,
      payload([text("wamid.1", "Hola", "2026-12-07T09:59:00.000Z")]),
    );
    expect(again.welcomeCandidates).toEqual([]);
    await scheduleWelcomes(db, again.welcomeCandidates, deps);
    expect(sent).toHaveLength(1);

    // And a later message of hers, minutes on, is the same conversation.
    const later = await recordInboundPayload(
      db,
      payload([text("wamid.3", "Gracias", "2026-12-07T09:59:50.000Z")]),
    );
    await scheduleWelcomes(db, later.welcomeCandidates, deps);
    expect(sent).toHaveLength(1);

    // The welcome left her message waiting for the team.
    const conversation = tables.whatsapp_conversations[0]!;
    expect(conversation.unread_count).toBe(3);
    expect(conversation.unanswered_since).not.toBeNull();
    expect(conversation.last_message_direction).toBe("in");
  });

  test("a setting that cannot be read is off: nothing is sent and the failure is logged without a text", async () => {
    const { tables, db } = empty();
    tables.app_settings.push({
      key: "whatsapp_welcome",
      value: { enabled: "yes" },
    });
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const summary = await recordInboundPayload(
      db,
      payload([text("wamid.1", "Hola", "2026-12-07T09:59:00.000Z")]),
    );
    const sent: TextSend[] = [];
    const outcomes = await welcomeWithin(db, summary.welcomeCandidates, {
      sendText: async (s) => (
        sent.push(s),
        { status: "sent", providerId: "x" }
      ),
      isConfigured: () => true,
      clock: () => NOW,
    });
    quiet.mockRestore();
    expect(outcomes).toEqual([]);
    expect(sent).toEqual([]);
  });

  test("a STOP written by a number nobody knew is stored and never welcomed", async () => {
    const { tables, db } = empty();
    tables.app_settings.push(SAVED(SETTING));
    const sent: TextSend[] = [];
    const summary = await recordInboundPayload(
      db,
      payload([text("wamid.1", "BAJA", "2026-12-07T09:59:00.000Z")]),
    );
    // The webhook has already written the number on the list by now.
    tables.whatsapp_suppressed_phones.push({ phone: PHONE, reason: "stop" });
    await scheduleWelcomes(db, summary.welcomeCandidates, {
      sendText: async (s) => (
        sent.push(s),
        { status: "sent", providerId: "x" }
      ),
      isConfigured: () => true,
      clock: () => NOW,
    });
    expect(sent).toEqual([]);
  });

  test("nothing in a log carries what the client wrote or the number", async () => {
    const { tables, db } = empty();
    tables.app_settings.push(SAVED(SETTING));
    const logged: string[] = [];
    const errors = spyOn(console, "error").mockImplementation((...a) => {
      logged.push(a.map(String).join(" "));
    });
    const summary = await recordInboundPayload(
      db,
      payload([
        text("wamid.1", "secreto de salud", "2026-12-07T09:59:00.000Z"),
      ]),
    );
    await welcomeWithin(db, summary.welcomeCandidates, {
      sendText: async () => ({
        status: "failed",
        error: "Invalid parameter",
        code: 100,
      }),
      isConfigured: () => true,
      clock: () => NOW,
    });
    errors.mockRestore();
    for (const line of logged) {
      expect(line).not.toContain("secreto");
      expect(line).not.toContain("34600112233");
      expect(line).not.toContain(SETTING.es);
    }
  });
});
