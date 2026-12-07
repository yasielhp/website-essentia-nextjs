import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { fakeInboxDb, TABLE_COLUMNS, type Row } from "./fake-inbox-db";

/**
 * The stand-in of the inbox's tables (`fake-inbox-db.ts`) is what the tests of
 * the webhook and of the dashboard's calls stand on, so it is held to the real
 * thing: its columns are the migration's, and `record_whatsapp_inbound` as the
 * fake writes it ends in the same state as the SQL function, step by step, on
 * a Postgres in memory (PGlite) that has the migration applied as it is.
 */

const FILE = join(
  import.meta.dir,
  "..",
  "..",
  "..",
  "..",
  "insforge",
  "migrations",
  "20261207_whatsapp_inbox.sql",
);

const WELCOME_FILE = join(
  import.meta.dir,
  "..",
  "..",
  "..",
  "..",
  "insforge",
  "migrations",
  "20261207_whatsapp_welcome.sql",
);

let db: PGlite;

const P = "+34600112233";
const C1 = "11111111-1111-4111-8111-111111111111";

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users (id uuid PRIMARY KEY);
    CREATE TABLE contacts (id uuid PRIMARY KEY, name text);
    INSERT INTO contacts VALUES ('${C1}', 'Ana');
  `);
  await db.exec(readFileSync(FILE, "utf8"));
  // The welcome's column comes from a migration of its own, applied on top.
  await db.exec(readFileSync(WELCOME_FILE, "utf8"));
}, 60_000);

afterAll(async () => {
  await db.close();
});

describe("the columns", () => {
  test.each(["whatsapp_conversations", "whatsapp_messages"])(
    "%s has the columns the migration makes, and the fake knows no others",
    async (table) => {
      const { rows } = await db.query<{ column_name: string }>(
        "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position",
        [table],
      );
      expect([...TABLE_COLUMNS[table]!].sort()).toEqual(
        rows.map((row) => row.column_name).sort(),
      );
    },
  );
});

describe("`record_whatsapp_inbound`", () => {
  type Step = {
    phone?: string;
    providerId: string;
    kind?: string;
    body?: string | null;
    profileName?: string | null;
    contactId?: string | null;
    resolved?: boolean;
    sentAt: string;
    preview?: string;
  };

  const steps: (Step | { answer: string } | { close: true })[] = [
    {
      providerId: "wamid.A",
      body: "uno",
      profileName: "Ana WA",
      sentAt: "2026-12-07T10:00:00.000Z",
      preview: "uno",
    },
    // Delivered again.
    {
      providerId: "wamid.A",
      body: "uno",
      profileName: "Ana WA",
      sentAt: "2026-12-07T10:00:00.000Z",
      preview: "uno",
    },
    // No profile name: the known one stays; a contact is found at last.
    {
      providerId: "wamid.B",
      body: "dos",
      contactId: C1,
      sentAt: "2026-12-07T10:05:00.000Z",
      preview: "dos",
    },
    // Late: older than the last one.
    {
      providerId: "wamid.C",
      body: "tres",
      sentAt: "2026-12-07T09:50:00.000Z",
      preview: "tres",
    },
    // The team answered at 10:20.
    { answer: "2026-12-07T10:20:00.000Z" },
    // She writes again: a new wait, and the alert is forgotten.
    {
      providerId: "wamid.D",
      body: "cuatro",
      sentAt: "2026-12-07T10:30:00.000Z",
      preview: "cuatro",
    },
    // Her contacts were read and nobody has her number now: unlinked. Then a
    // look-up that could not be made leaves it as it is, and one that found a
    // contact links it again.
    {
      providerId: "wamid.D2",
      body: "cinco",
      contactId: null,
      resolved: true,
      sentAt: "2026-12-07T10:30:30.000Z",
      preview: "cinco",
    },
    {
      providerId: "wamid.D3",
      body: "seis",
      contactId: C1,
      sentAt: "2026-12-07T10:30:40.000Z",
      preview: "seis",
    },
    {
      providerId: "wamid.D4",
      body: "siete",
      contactId: null,
      sentAt: "2026-12-07T10:30:50.000Z",
      preview: "siete",
    },
    // Somebody else.
    {
      phone: "+34611000222",
      providerId: "wamid.E",
      kind: "image",
      body: null,
      sentAt: "2026-12-07T10:31:00.000Z",
      preview: "Foto",
    },
    // The team answers her again and closes it; then a thumbs-up arrives: shown on
    // the list, but nothing to answer (no wait, nothing unread, still closed).
    { answer: "2026-12-07T10:40:00.000Z" },
    { close: true },
    {
      providerId: "wamid.F",
      kind: "reaction",
      body: "👍",
      sentAt: "2026-12-07T10:45:00.000Z",
      preview: "Reacción: 👍",
    },
    // A reaction from a number that never wrote makes a conversation with no
    // window, nothing unread and no wait.
    {
      phone: "+34622000333",
      providerId: "wamid.G",
      kind: "reaction",
      body: "❤️",
      sentAt: "2026-12-07T10:50:00.000Z",
      preview: "Reacción: ❤️",
    },
  ];

  const iso = (value: unknown) =>
    value === null || value === undefined
      ? null
      : new Date(value as string | Date).toISOString();

  const view = (c: Row) => ({
    phone: c.phone,
    contact_id: c.contact_id ?? null,
    profile_name: c.profile_name ?? null,
    status: c.status,
    handler: c.handler,
    last_inbound_at: iso(c.last_inbound_at),
    last_message_at: iso(c.last_message_at),
    last_message_preview: c.last_message_preview ?? null,
    last_message_direction: c.last_message_direction ?? null,
    unread_count: c.unread_count,
    unanswered_since: iso(c.unanswered_since),
    alerted_at: iso(c.alerted_at),
  });

  test("the fake ends in the same state as the SQL function after every step", async () => {
    const tables = {
      whatsapp_conversations: [] as Row[],
      whatsapp_messages: [] as Row[],
    };
    const fake = fakeInboxDb(tables, {
      now: () => new Date("2026-12-07T11:00:00.000Z"),
    });

    for (const step of steps) {
      if ("close" in step) {
        await db.query(
          "UPDATE whatsapp_conversations SET status = 'closed', unread_count = 0, unanswered_since = NULL, alerted_at = NULL WHERE phone = $1",
          [P],
        );
        Object.assign(
          tables.whatsapp_conversations.find((c) => c.phone === P)!,
          {
            status: "closed",
            unread_count: 0,
            unanswered_since: null,
            alerted_at: null,
          },
        );
      } else if ("answer" in step) {
        await db.query(
          "UPDATE whatsapp_conversations SET unanswered_since = NULL, alerted_at = $1 WHERE phone = $2",
          [step.answer, P],
        );
        const fakeConversation = tables.whatsapp_conversations.find(
          (c) => c.phone === P,
        )!;
        fakeConversation.unanswered_since = null;
        fakeConversation.alerted_at = step.answer;
      } else {
        const phone = step.phone ?? P;
        const args = {
          p_phone: phone,
          p_provider_id: step.providerId,
          p_kind: step.kind ?? "text",
          p_body: step.body ?? null,
          p_media: null,
          p_reply_to_provider_id: null,
          p_profile_name: step.profileName ?? null,
          p_contact_id: step.contactId ?? null,
          p_contact_resolved: step.resolved ?? false,
          p_sent_at: step.sentAt,
          p_preview: step.preview ?? "",
        };
        const real = await db.query<{ inserted: boolean }>(
          "SELECT * FROM public.record_whatsapp_inbound($1, $2, $3, $4, NULL, NULL, $5, $6::uuid, $7::timestamptz, $8, $9::boolean)",
          [
            args.p_phone,
            args.p_provider_id,
            args.p_kind,
            args.p_body,
            args.p_profile_name,
            args.p_contact_id,
            args.p_sent_at,
            args.p_preview,
            args.p_contact_resolved,
          ],
        );
        const { data } = await (
          fake.db as unknown as {
            rpc: (
              name: string,
              args: Row,
            ) => Promise<{ data: { inserted: boolean }[] }>;
          }
        ).rpc("record_whatsapp_inbound", args);
        expect(data[0]!.inserted).toBe(real.rows[0]!.inserted);
      }

      const { rows } = await db.query<Row>(
        "SELECT * FROM whatsapp_conversations ORDER BY phone",
      );
      expect(
        [...tables.whatsapp_conversations]
          .sort((a, b) => String(a.phone).localeCompare(String(b.phone)))
          .map(view),
      ).toEqual(rows.map(view));
    }

    const { rows: messages } = await db.query<Row>(
      "SELECT provider_id, direction, author, kind, status, body FROM whatsapp_messages ORDER BY provider_id",
    );
    const columns = [
      "provider_id",
      "direction",
      "author",
      "kind",
      "status",
      "body",
    ];
    const ours = [...tables.whatsapp_messages]
      .sort((a, b) =>
        String(a.provider_id).localeCompare(String(b.provider_id)),
      )
      .map((row): Row => Object.fromEntries(columns.map((c) => [c, row[c]])));
    expect(ours).toEqual(messages);
  });
});

describe("delete (what the retention job stands on)", () => {
  const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

  function two() {
    const tables = {
      whatsapp_conversations: [
        { id: A, last_message_at: "2025-01-01T00:00:00.000Z" } as Row,
        { id: B, last_message_at: "2026-12-01T00:00:00.000Z" } as Row,
      ],
      whatsapp_messages: [
        { id: "m1", conversation_id: A } as Row,
        { id: "m2", conversation_id: A } as Row,
        { id: "m3", conversation_id: B } as Row,
      ],
    };
    return { tables, ...fakeInboxDb(tables) };
  }

  test("removes the rows that match and answers them, and a conversation takes its messages with it", async () => {
    const { tables, db } = two();
    const { data, error } = await db
      .from("whatsapp_conversations")
      .delete()
      .lt("last_message_at", "2026-01-01T00:00:00.000Z")
      .select("id");
    expect(error).toBeNull();
    expect(data).toEqual([{ id: A }]);
    expect(tables.whatsapp_conversations.map((r) => r.id)).toEqual([B]);
    expect(tables.whatsapp_messages.map((r) => r.id)).toEqual(["m3"]);
  });

  test("a condition that no longer holds deletes nothing", async () => {
    const { tables, db } = two();
    const { data } = await db
      .from("whatsapp_conversations")
      .delete()
      .eq("id", A)
      .gt("last_message_at", "2026-01-01T00:00:00.000Z")
      .select("id");
    expect(data).toEqual([]);
    expect(tables.whatsapp_conversations).toHaveLength(2);
    expect(tables.whatsapp_messages).toHaveLength(3);
  });

  test("a failure the test asks for is a database error and nothing is removed", async () => {
    const tables = two().tables;
    const { db } = fakeInboxDb(tables, {
      fail: ({ kind }) => kind === "delete",
    });
    const { error } = await db
      .from("whatsapp_conversations")
      .delete()
      .eq("id", A)
      .select("id");
    expect(error).not.toBeNull();
    expect(tables.whatsapp_conversations).toHaveLength(2);
  });
});
