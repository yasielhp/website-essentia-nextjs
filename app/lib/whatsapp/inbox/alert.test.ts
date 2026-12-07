import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { INBOX_PATH } from "@/(dashboard)/dashboard/whatsapp/_lib/selection";
import {
  alertName,
  ALERT_BATCH,
  INBOX_ROUTE,
  sendUnansweredAlert,
  sinceLabel,
  UNANSWERED_AFTER_MS,
  type AlertDeps,
} from "./alert";
import { fakeInboxDb, uuid, type Row } from "./fake-inbox-db";

/**
 * The email to the office about clients who wait for an answer: who is due,
 * when (only while the centre is open, on the Canary clock), that the
 * conversations are CLAIMED before the email goes and only the claimed ones are
 * named in it, that a refusal gives the claim back and a send with no answer
 * does not, and that what the clients wrote never reaches it.
 */

const MIN = 60_000;
const HOUR = 3_600_000;
/** 10:00 in the Canary Islands, in winter (UTC+0), the centre is open. */
const OPEN = new Date("2026-12-07T10:00:00.000Z");
const ago = (ms: number, from: Date = OPEN) =>
  new Date(from.getTime() - ms).toISOString();
let quiet: ReturnType<typeof spyOn> | undefined;

type Tables = {
  whatsapp_conversations: Row[];
  whatsapp_messages: Row[];
  contacts: Row[];
};
let tables: Tables;
let made: ReturnType<typeof fakeInboxDb>;

function conversation(n: number, over: Row = {}): Row {
  return {
    id: uuid(100 + n),
    phone: `+3460000${String(1000 + n)}`,
    contact_id: null,
    profile_name: null,
    status: "open",
    handler: "team",
    last_inbound_at: ago(20 * MIN),
    last_message_at: ago(20 * MIN),
    last_message_preview: "tengo un dolor fuerte en la espalda",
    last_message_direction: "in",
    unread_count: 1,
    unanswered_since: ago(20 * MIN),
    alerted_at: null,
    created_at: ago(HOUR),
    updated_at: ago(20 * MIN),
    ...over,
  };
}

function load(
  data: Partial<Tables> = {},
  options: Parameters<typeof fakeInboxDb>[1] = {},
) {
  tables = {
    whatsapp_conversations: [],
    whatsapp_messages: [],
    contacts: [],
    ...data,
  };
  made = fakeInboxDb(tables, { now: () => OPEN, ...options });
}

type Mail = { to: string; subject: string; html: string };

function mailer(
  answer: { error: unknown } | (() => Promise<{ error: unknown }>) = {
    error: null,
  },
) {
  const sent: { mail: Mail; stamped: (string | null)[] }[] = [];
  const deps: Omit<AlertDeps, "now"> = {
    to: "info@essentia.test",
    appUrl: "https://app.essentia.test/",
    isConfigured: () => true,
    send: async (mail) => {
      sent.push({
        mail,
        stamped: tables.whatsapp_conversations.map(
          (c) => c.alerted_at as string | null,
        ),
      });
      return typeof answer === "function" ? answer() : answer;
    },
  };
  return { sent, deps };
}

const run = (deps: Omit<AlertDeps, "now">, now: Date = OPEN) =>
  sendUnansweredAlert(made.db, { ...deps, now });

beforeEach(() => {
  quiet = spyOn(console, "error").mockImplementation(() => {});
  load();
});
afterEach(() => quiet?.mockRestore());

describe("the opening hours (the Canary clock, winter and summer)", () => {
  test("closed: nothing is read, stamped or sent; what came in at night waits for the opening", async () => {
    load({
      whatsapp_conversations: [
        conversation(1, { unanswered_since: "2026-12-06T22:00:00.000Z" }),
      ],
    });
    const m = mailer();
    // 07:55 in winter: the centre opens at 08:00.
    const early = await run(m.deps, new Date("2026-12-07T07:55:00.000Z"));
    expect(early).toEqual({ status: "closed" });
    expect(made.log).toHaveLength(0);
    expect(m.sent).toHaveLength(0);
    expect(tables.whatsapp_conversations[0]!.alerted_at).toBeNull();

    // 08:00: the first run of the day alerts about the one from 22:00.
    const opening = await run(m.deps, new Date("2026-12-07T08:00:00.000Z"));
    expect(opening).toEqual({ status: "sent", count: 1 });
    expect(m.sent).toHaveLength(1);
  });

  test("closed at 17:00 sharp and after; open at 16:55", async () => {
    load({ whatsapp_conversations: [conversation(1)] });
    const m = mailer();
    expect(await run(m.deps, new Date("2026-12-07T17:00:00.000Z"))).toEqual({
      status: "closed",
    });
    expect(await run(m.deps, new Date("2026-12-07T23:30:00.000Z"))).toEqual({
      status: "closed",
    });
    expect(
      (await run(m.deps, new Date("2026-12-07T16:55:00.000Z"))).status,
    ).toBe("sent");
  });

  test("in summer the Canary clock is an hour ahead of UTC: 07:30 UTC is 08:30, open; 06:30 UTC is 07:30, closed", async () => {
    const summer = (hhmm: string) => new Date(`2026-07-07T${hhmm}:00.000Z`);
    load({
      whatsapp_conversations: [
        conversation(1, { unanswered_since: "2026-07-06T20:00:00.000Z" }),
      ],
    });
    const m = mailer();
    expect(await run(m.deps, summer("06:30"))).toEqual({ status: "closed" });
    expect((await run(m.deps, summer("07:30"))).status).toBe("sent");
  });
});

describe("who is due", () => {
  test("15 minutes of waiting is due, 14 is not", async () => {
    load({
      whatsapp_conversations: [
        conversation(1, { unanswered_since: ago(UNANSWERED_AFTER_MS) }),
        conversation(2, { unanswered_since: ago(UNANSWERED_AFTER_MS - MIN) }),
      ],
    });
    const m = mailer();
    expect(await run(m.deps)).toEqual({ status: "sent", count: 1 });
    expect(tables.whatsapp_conversations[0]!.alerted_at).toBe(
      OPEN.toISOString(),
    );
    expect(tables.whatsapp_conversations[1]!.alerted_at).toBeNull();
  });

  test("nobody waiting, nobody already alerted about, no closed or answered conversation", async () => {
    load({
      whatsapp_conversations: [
        conversation(1, { alerted_at: ago(5 * MIN) }),
        conversation(2, { status: "closed" }),
        conversation(3, { unanswered_since: null }),
      ],
    });
    const m = mailer();
    expect(await run(m.deps)).toEqual({ status: "none" });
    expect(m.sent).toHaveLength(0);
    expect(tables.whatsapp_conversations.map((c) => c.alerted_at)).toEqual([
      ago(5 * MIN),
      null,
      null,
    ]);
  });

  test("the next run does not alert about the same wait again", async () => {
    load({ whatsapp_conversations: [conversation(1)] });
    const m = mailer();
    expect(await run(m.deps)).toEqual({ status: "sent", count: 1 });
    expect(await run(m.deps, new Date(OPEN.getTime() + 5 * MIN))).toEqual({
      status: "none",
    });
    expect(m.sent).toHaveLength(1);
  });

  test("a client who is answered and then waits again is alerted about again (the answer cleared the mark)", async () => {
    load({ whatsapp_conversations: [conversation(1)] });
    const m = mailer();
    await run(m.deps);
    // The team answered (send.ts clears both marks), then she wrote again.
    Object.assign(tables.whatsapp_conversations[0]!, {
      alerted_at: null,
      unanswered_since: ago(16 * MIN, new Date(OPEN.getTime() + HOUR)),
    });
    expect(await run(m.deps, new Date(OPEN.getTime() + HOUR))).toEqual({
      status: "sent",
      count: 1,
    });
    expect(m.sent).toHaveLength(2);
  });
});

describe("ONE email, and only for what was claimed", () => {
  test("every client who waits is in one email, the oldest first, and the subject says how many and no name", async () => {
    load({
      whatsapp_conversations: [
        conversation(1, {
          unanswered_since: ago(30 * MIN),
          profile_name: "Luis WA",
        }),
        conversation(2, {
          unanswered_since: ago(90 * MIN),
          profile_name: "Marta WA",
        }),
        conversation(3, { unanswered_since: ago(45 * MIN) }),
      ],
    });
    const m = mailer();
    expect(await run(m.deps)).toEqual({ status: "sent", count: 3 });
    expect(m.sent).toHaveLength(1);
    const { mail } = m.sent[0]!;
    expect(mail.to).toBe("info@essentia.test");
    expect(mail.subject).toBe("WhatsApp: 3 conversaciones sin responder");
    expect(mail.html.indexOf("Marta WA")).toBeLessThan(
      mail.html.indexOf("Luis WA"),
    );
    expect(mail.html).toContain("+34600001003");
    expect(mail.subject).not.toContain("Marta");
  });

  test("the conversations are stamped BEFORE the email goes", async () => {
    load({ whatsapp_conversations: [conversation(1), conversation(2)] });
    const m = mailer();
    await run(m.deps);
    expect(m.sent[0]!.stamped).toEqual([
      OPEN.toISOString(),
      OPEN.toISOString(),
    ]);
  });

  test("a client who was answered between the read and the claim is not in the email", async () => {
    load(
      { whatsapp_conversations: [conversation(1), conversation(2)] },
      {
        beforeUpdate: (table) => {
          // The team answers the first one just before the claim lands.
          if (table === "whatsapp_conversations") {
            Object.assign(tables.whatsapp_conversations[0]!, {
              unanswered_since: null,
              alerted_at: null,
            });
          }
        },
      },
    );
    const m = mailer();
    expect(await run(m.deps)).toEqual({ status: "sent", count: 1 });
    expect(m.sent[0]!.mail.html).toContain("+34600001002");
    expect(m.sent[0]!.mail.html).not.toContain("+34600001001");
    expect(tables.whatsapp_conversations[0]!.alerted_at).toBeNull();
  });

  test("one conversation: the link opens it; several: the link opens the inbox", async () => {
    load({ whatsapp_conversations: [conversation(1)] });
    const one = mailer();
    await run(one.deps);
    expect(one.sent[0]!.mail.html).toContain(
      `href="https://app.essentia.test${INBOX_ROUTE}?c=${uuid(101)}"`,
    );
    load({ whatsapp_conversations: [conversation(1), conversation(2)] });
    const two = mailer();
    await run(two.deps);
    expect(two.sent[0]!.mail.html).toContain(
      `href="https://app.essentia.test${INBOX_ROUTE}"`,
    );
  });

  test("the route is the inbox's own", () => {
    expect(INBOX_ROUTE).toBe(INBOX_PATH);
  });

  test("no more than a batch is claimed in a run; the rest are the next run's", async () => {
    load({
      whatsapp_conversations: Array.from({ length: ALERT_BATCH + 7 }, (_, i) =>
        conversation(i + 1),
      ),
    });
    const m = mailer();
    expect(await run(m.deps)).toEqual({ status: "sent", count: ALERT_BATCH });
    expect(await run(m.deps)).toEqual({ status: "sent", count: 7 });
  });
});

describe("what the email says of whom, and never what they wrote", () => {
  test("her contact's name, else her WhatsApp profile name, else her number", async () => {
    load({
      whatsapp_conversations: [
        conversation(1, { contact_id: uuid(301), profile_name: "ana wa" }),
        conversation(2, { profile_name: "Luis WA" }),
        conversation(3),
      ],
      contacts: [{ id: uuid(301), first_name: "Ana", last_name: "Pérez" }],
    });
    const m = mailer();
    await run(m.deps);
    const html = m.sent[0]!.mail.html;
    expect(html).toContain("Ana Pérez");
    expect(html).not.toContain("ana wa");
    expect(html).toContain("Luis WA");
    expect(html).toContain("+34600001003");
  });

  test("names are strangers' words: escaped, one line, cut short", async () => {
    load({
      whatsapp_conversations: [
        conversation(1, {
          profile_name: `<script>alert(1)</script>\n${"x".repeat(200)}`,
        }),
      ],
    });
    const m = mailer();
    await run(m.deps);
    const html = m.sent[0]!.mail.html;
    expect(html).not.toContain("<script");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("x".repeat(100));
  });

  test("a name that cannot be read does not keep the email: the profile name and the number are enough", async () => {
    load(
      {
        whatsapp_conversations: [
          conversation(1, { contact_id: uuid(301), profile_name: "Ana WA" }),
        ],
        contacts: [{ id: uuid(301), first_name: "Ana", last_name: "Pérez" }],
      },
      { fail: ({ table }) => table === "contacts" },
    );
    const m = mailer();
    expect(await run(m.deps)).toEqual({ status: "sent", count: 1 });
    expect(m.sent[0]!.mail.html).toContain("Ana WA");
  });

  test("NOTHING a client wrote is read, so nothing of it can be sent: not a message, not the list's last line", async () => {
    load({
      whatsapp_conversations: [conversation(1)],
      whatsapp_messages: [
        {
          id: uuid(501),
          conversation_id: uuid(101),
          body: "tengo un dolor fuerte en la espalda",
        },
      ],
    });
    const m = mailer();
    await run(m.deps);
    const html = m.sent[0]!.mail.html;
    expect(html).not.toContain("dolor");
    expect(html).not.toContain("espalda");
    // Not even asked for: no query touches the messages, and none selects the preview.
    expect(made.log.some((q) => q.table === "whatsapp_messages")).toBe(false);
    for (const query of made.log) {
      for (const step of query.chain) {
        if (step.name === "select" || step.name === "update") {
          expect(JSON.stringify(step.args)).not.toMatch(/preview|body/);
        }
      }
    }
  });
});

describe("when the email does not go", () => {
  test("Resend refuses it: the stamps are given back and the next run tries again", async () => {
    load({ whatsapp_conversations: [conversation(1), conversation(2)] });
    const refusing = mailer({ error: { message: "rate limited" } });
    expect(await run(refusing.deps)).toEqual({ status: "refused", count: 2 });
    expect(tables.whatsapp_conversations.map((c) => c.alerted_at)).toEqual([
      null,
      null,
    ]);
    const working = mailer();
    expect(await run(working.deps, new Date(OPEN.getTime() + 5 * MIN))).toEqual(
      {
        status: "sent",
        count: 2,
      },
    );
  });

  test("a stamp somebody else wrote is never taken back by a refusal", async () => {
    load({ whatsapp_conversations: [conversation(1)] });
    const refusing = mailer(async () => {
      // Meanwhile another run stamped it again, at another instant.
      tables.whatsapp_conversations[0]!.alerted_at = "2026-12-07T10:00:01.000Z";
      return { error: { message: "no" } };
    });
    await run(refusing.deps);
    expect(tables.whatsapp_conversations[0]!.alerted_at).toBe(
      "2026-12-07T10:00:01.000Z",
    );
  });

  test("a send with no answer may have gone: the stamps stay, and nothing is sent twice", async () => {
    load({ whatsapp_conversations: [conversation(1)] });
    const silent = mailer(async () => {
      throw new Error("socket hang up");
    });
    expect(await run(silent.deps)).toEqual({ status: "unconfirmed", count: 1 });
    expect(tables.whatsapp_conversations[0]!.alerted_at).toBe(
      OPEN.toISOString(),
    );
    const working = mailer();
    expect(await run(working.deps, new Date(OPEN.getTime() + 5 * MIN))).toEqual(
      {
        status: "none",
      },
    );
    expect(working.sent).toHaveLength(0);
  });

  test("no way to send email: nothing is read and nothing is stamped", async () => {
    load({ whatsapp_conversations: [conversation(1)] });
    const m = mailer();
    expect(await run({ ...m.deps, isConfigured: () => false })).toEqual({
      status: "not_configured",
    });
    expect(made.log).toHaveLength(0);
    expect(tables.whatsapp_conversations[0]!.alerted_at).toBeNull();
  });

  test("a database that cannot be read, or claimed, is `failed` and nothing is sent", async () => {
    load(
      { whatsapp_conversations: [conversation(1)] },
      {
        fail: ({ kind }) => kind === "select",
      },
    );
    const reading = mailer();
    expect(await run(reading.deps)).toEqual({ status: "failed" });
    expect(reading.sent).toHaveLength(0);

    load(
      { whatsapp_conversations: [conversation(1)] },
      {
        fail: ({ kind }) => kind === "update",
      },
    );
    const claiming = mailer();
    expect(await run(claiming.deps)).toEqual({ status: "failed" });
    expect(claiming.sent).toHaveLength(0);
    expect(tables.whatsapp_conversations[0]!.alerted_at).toBeNull();
  });

  test("the log says how many, never who", async () => {
    load({
      whatsapp_conversations: [conversation(1, { profile_name: "Ana WA" })],
    });
    await run(mailer({ error: { message: "no" } }).deps);
    await run(
      mailer(async () => {
        throw new Error("socket hang up");
      }).deps,
      new Date(OPEN.getTime() + 5 * MIN),
    );
    const logged = JSON.stringify(quiet?.mock.calls);
    expect(logged).not.toContain("Ana WA");
    expect(logged).not.toContain("+34600001001");
    expect(logged).not.toContain("dolor");
  });
});

describe("how a wait is written", () => {
  test("the Canary day and hour, in Spanish", () => {
    expect(sinceLabel("2026-12-06T22:40:00.000Z")).toBe("6 dic, 22:40");
    // Summer: UTC+1.
    expect(sinceLabel("2026-07-06T22:40:00.000Z")).toBe("6 jul, 23:40");
    expect(sinceLabel("not a time")).toBe("?");
  });

  test("a name is one line, the contact's first", () => {
    expect(
      alertName(
        { first_name: "Ana", last_name: null },
        { profile_name: "x", phone: "+34600" },
      ),
    ).toBe("Ana");
    expect(
      alertName(undefined, { profile_name: " \n ", phone: "+34600112233" }),
    ).toBe("+34600112233");
  });
});
