import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";

/**
 * `insforge/migrations/20261207_whatsapp_inbox.sql`, applied as it is (twice:
 * it can be run again) to a Postgres in memory that has the roles Supabase has:
 *
 *   - `app_owner`    the owner of the tables (`postgres` on the VPS);
 *   - `anon`, `authenticated`  the browser's two roles, holding every
 *     privilege on every new table and function BY DEFAULT, as Supabase's
 *     default privileges give them (so what the file revokes is real);
 *   - `service_role` NOT the owner, with BYPASSRLS and NO default privilege,
 *     as a restore leaves it: whatever it can do, the file's own GRANTs gave it;
 *   - `stranger`     a role nobody granted anything: what PUBLIC would give.
 *
 * Then each role does what the code does, and what it must not be able to do.
 * The function is checked the way the webhook calls it, as `service_role`.
 *
 * What it cannot show: two deliveries of one message racing (PGlite is one
 * session; the unique constraint and `ON CONFLICT` are what decide them, and
 * the sequential repeat is what is tested), and the live server's own
 * handling of the file.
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
const source = readFileSync(FILE, "utf8");

const SIGNATURE =
  "public.record_whatsapp_inbound(text, text, text, text, jsonb, text, text, uuid, timestamptz, text, boolean)";

let db: PGlite;

type Role = "anon" | "authenticated" | "service_role" | "stranger";

/** The SQLSTATE a statement fails with, "none" if it does not. */
async function sqlstate(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
    return "none";
  } catch (error) {
    return (error as { code?: string }).code ?? "no code";
  }
}

/** Runs as one role (never the owner), and always comes back to the owner. */
async function as<T>(role: Role, run: () => Promise<T>): Promise<T> {
  await db.exec(`RESET ROLE; SET ROLE ${role}`);
  try {
    return await run();
  } finally {
    await db.exec("RESET ROLE; SET ROLE app_owner");
  }
}

const rows = async <T = Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
): Promise<T[]> => (await db.query<T>(sql, params)).rows;

const PHONE = "+34600112233";
const CONTACT = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";

type Recorded = {
  conversation_id: string;
  message_id: string;
  inserted: boolean;
};

type Inbound = {
  phone?: string;
  providerId?: string;
  kind?: string;
  body?: string | null;
  media?: unknown;
  replyTo?: string | null;
  profileName?: string | null;
  contactId?: string | null;
  /** Whether `contactId` is the answer of a look-up that was made (NULL: nobody, or several). */
  contactResolved?: boolean;
  sentAt?: string | null;
  preview?: string | null;
};

/** Calls `record_whatsapp_inbound` as the webhook does: as `service_role`, by position. */
async function record(inbound: Inbound = {}): Promise<Recorded> {
  const media =
    inbound.media === undefined ? null : JSON.stringify(inbound.media);
  const result = await as("service_role", () =>
    rows<Recorded>(
      "SELECT * FROM public.record_whatsapp_inbound($1, $2, $3, $4, $5::jsonb, $6, $7, $8::uuid, $9::timestamptz, $10, $11::boolean)",
      [
        inbound.phone ?? PHONE,
        inbound.providerId ?? "wamid.A",
        inbound.kind ?? "text",
        inbound.body === undefined ? "Hola" : inbound.body,
        media,
        inbound.replyTo ?? null,
        inbound.profileName === undefined ? null : inbound.profileName,
        inbound.contactId ?? null,
        inbound.sentAt === undefined ? "2026-12-07T10:00:00Z" : inbound.sentAt,
        inbound.preview === undefined ? "Hola" : inbound.preview,
        inbound.contactResolved ?? false,
      ],
    ),
  );
  expect(result).toHaveLength(1);
  return result[0] as Recorded;
}

type Conversation = {
  id: string;
  phone: string;
  contact_id: string | null;
  profile_name: string | null;
  status: string;
  handler: string;
  last_inbound_at: Date | null;
  last_message_at: Date | null;
  last_message_preview: string | null;
  last_message_direction: string | null;
  unread_count: number;
  unanswered_since: Date | null;
  alerted_at: Date | null;
  created_at: Date;
  updated_at: Date;
};

const conversation = async (phone = PHONE): Promise<Conversation> => {
  const found = await rows<Conversation>(
    "SELECT * FROM whatsapp_conversations WHERE phone = $1",
    [phone],
  );
  expect(found).toHaveLength(1);
  return found[0] as Conversation;
};

const iso = (value: Date | null) => value?.toISOString() ?? null;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE ROLE stranger NOLOGIN;
    CREATE ROLE app_owner NOLOGIN;
    GRANT ALL ON SCHEMA public TO app_owner;
    GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role, stranger;
    CREATE SCHEMA auth AUTHORIZATION app_owner;
    GRANT USAGE ON SCHEMA auth TO app_owner;
    ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA public
      GRANT ALL ON TABLES TO anon, authenticated;
    ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA public
      GRANT ALL ON FUNCTIONS TO anon, authenticated;
    SET ROLE app_owner;
    CREATE TABLE auth.users (id uuid PRIMARY KEY);
    CREATE TABLE contacts (id uuid PRIMARY KEY, name text);
    INSERT INTO auth.users VALUES ('${USER}');
    INSERT INTO contacts VALUES ('${CONTACT}', 'Ana');
  `);
  await db.exec(source);
  await db.exec(source);
}, 60_000);

beforeEach(async () => {
  await db.exec(
    "RESET ROLE; SET ROLE app_owner; DELETE FROM whatsapp_messages; DELETE FROM whatsapp_conversations",
  );
});

afterAll(async () => {
  await db.close();
});

describe("the file", () => {
  test("says on its first line that it was not applied", () => {
    // Change this line, and the file's, when it is applied.
    expect(source.split("\n")[0]).toBe("-- NOT APPLIED YET");
  });

  test("has a rollback block, and runs in one transaction", () => {
    expect(source).toMatch(/^BEGIN;$/m);
    expect(source).toMatch(/^COMMIT;$/m);
    expect(source).toMatch(/^-- ROLLBACK/m);
  });

  test("applied twice leaves each object once", async () => {
    expect(
      await rows(
        "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'whatsapp_%' ORDER BY 1",
      ),
    ).toEqual([
      { tablename: "whatsapp_conversations" },
      { tablename: "whatsapp_messages" },
    ]);
    expect(
      await rows(
        "SELECT proname FROM pg_proc WHERE proname = 'record_whatsapp_inbound'",
      ),
    ).toHaveLength(1);
    expect(
      await rows(
        "SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename LIKE 'whatsapp_%' ORDER BY 1",
      ),
    ).toEqual([
      { indexname: "whatsapp_conversations_contact_idx" },
      { indexname: "whatsapp_conversations_last_message_idx" },
      { indexname: "whatsapp_conversations_phone_key" },
      { indexname: "whatsapp_conversations_pkey" },
      { indexname: "whatsapp_conversations_unanswered_idx" },
      { indexname: "whatsapp_messages_conversation_idx" },
      { indexname: "whatsapp_messages_pending_media_idx" },
      { indexname: "whatsapp_messages_pkey" },
      { indexname: "whatsapp_messages_provider_id_key" },
    ]);
  });
});

describe("row level security and privileges", () => {
  const TABLES = ["whatsapp_conversations", "whatsapp_messages"] as const;
  const PRIVILEGES = [
    "SELECT",
    "INSERT",
    "UPDATE",
    "DELETE",
    "TRUNCATE",
    "REFERENCES",
    "TRIGGER",
  ] as const;

  test("RLS is on in both tables and no policy exists", async () => {
    expect(
      await rows(
        "SELECT relname, relrowsecurity FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relname LIKE 'whatsapp_%' AND relkind = 'r' ORDER BY 1",
      ),
    ).toEqual([
      { relname: "whatsapp_conversations", relrowsecurity: true },
      { relname: "whatsapp_messages", relrowsecurity: true },
    ]);
    expect(
      await rows(
        "SELECT tablename FROM pg_policies WHERE schemaname = 'public' AND tablename LIKE 'whatsapp_%'",
      ),
    ).toEqual([]);
  });

  test("the browser's roles, and a role nobody granted anything, hold NO privilege on either table", async () => {
    for (const role of ["anon", "authenticated", "stranger"]) {
      for (const table of TABLES) {
        for (const privilege of PRIVILEGES) {
          const [answer] = await rows<{ has: boolean }>(
            "SELECT has_table_privilege($1, $2, $3) AS has",
            [role, `public.${table}`, privilege],
          );
          expect({ role, table, privilege, has: answer?.has }).toEqual({
            role,
            table,
            privilege,
            has: false,
          });
        }
      }
    }
  });

  test("service_role, which is not the owner, can read, write and delete both: the file's own GRANT", async () => {
    for (const table of TABLES) {
      for (const privilege of ["SELECT", "INSERT", "UPDATE", "DELETE"]) {
        const [answer] = await rows<{ has: boolean }>(
          "SELECT has_table_privilege('service_role', $1, $2) AS has",
          [`public.${table}`, privilege],
        );
        expect({ table, privilege, has: answer?.has }).toEqual({
          table,
          privilege,
          has: true,
        });
      }
    }
    expect(
      await rows<{ owner: string }>(
        "SELECT tableowner AS owner FROM pg_tables WHERE tablename = 'whatsapp_messages'",
      ),
    ).toEqual([{ owner: "app_owner" }]);
  });

  test("anon and authenticated are refused every statement, reads included", async () => {
    await record();
    for (const role of ["anon", "authenticated"] as const) {
      for (const sql of [
        "SELECT * FROM whatsapp_conversations",
        "SELECT * FROM whatsapp_messages",
        "INSERT INTO whatsapp_conversations (phone) VALUES ('+34600000000')",
        "INSERT INTO whatsapp_messages (conversation_id, direction, author, kind, status) SELECT id, 'in', 'client', 'text', 'received' FROM whatsapp_conversations",
        "UPDATE whatsapp_conversations SET unread_count = 0",
        "UPDATE whatsapp_messages SET body = 'x'",
        "DELETE FROM whatsapp_conversations",
        "DELETE FROM whatsapp_messages",
        "TRUNCATE whatsapp_messages",
      ]) {
        expect({
          role,
          sql,
          state: await as(role, () => sqlstate(() => db.query(sql))),
        }).toEqual({ role, sql, state: "42501" });
      }
    }
    // Nothing was touched.
    expect(await rows("SELECT * FROM whatsapp_messages")).toHaveLength(1);
  });

  test("and if a privilege ever slipped back to a browser role, RLS with no policy still shows it nothing", async () => {
    await record();
    await db.exec(
      "GRANT SELECT ON whatsapp_conversations, whatsapp_messages TO authenticated",
    );
    try {
      expect(
        await as("authenticated", () =>
          rows("SELECT * FROM whatsapp_conversations"),
        ),
      ).toEqual([]);
      expect(
        await as("authenticated", () =>
          rows("SELECT * FROM whatsapp_messages"),
        ),
      ).toEqual([]);
    } finally {
      await db.exec(
        "REVOKE SELECT ON whatsapp_conversations, whatsapp_messages FROM authenticated",
      );
    }
  });

  test("service_role reads, updates and deletes through the tables themselves", async () => {
    await record();
    const read = await as("service_role", () =>
      rows("SELECT id FROM whatsapp_conversations"),
    );
    expect(read).toHaveLength(1);
    await as("service_role", () =>
      db.query("UPDATE whatsapp_conversations SET unread_count = 0"),
    );
    await as("service_role", () => db.query("DELETE FROM whatsapp_messages"));
    await as("service_role", () =>
      db.query("DELETE FROM whatsapp_conversations"),
    );
    expect(await rows("SELECT id FROM whatsapp_conversations")).toEqual([]);
  });

  test("the function is not SECURITY DEFINER and only service_role may run it", async () => {
    expect(
      await rows<{ prosecdef: boolean }>(
        `SELECT prosecdef FROM pg_proc WHERE oid = '${SIGNATURE}'::regprocedure`,
      ),
    ).toEqual([{ prosecdef: false }]);

    for (const [role, expected] of [
      ["anon", false],
      ["authenticated", false],
      // What PUBLIC would give: a role nobody granted anything.
      ["stranger", false],
      ["service_role", true],
    ] as const) {
      const [answer] = await rows<{ has: boolean }>(
        "SELECT has_function_privilege($1, $2, 'EXECUTE') AS has",
        [role, SIGNATURE],
      );
      expect({ role, has: answer?.has }).toEqual({ role, has: expected });
    }
  });

  test("and calling it as anon, authenticated or an unprivileged role fails with 42501", async () => {
    for (const role of ["anon", "authenticated", "stranger"] as const) {
      expect(
        await as(role, () =>
          sqlstate(() =>
            db.query(
              "SELECT * FROM public.record_whatsapp_inbound('+34600112233', 'wamid.X', 'text', 'hola', NULL, NULL, NULL, NULL, now(), 'hola')",
            ),
          ),
        ),
      ).toBe("42501");
    }
    expect(await rows("SELECT * FROM whatsapp_messages")).toEqual([]);
  });
});

describe("recording a message", () => {
  test("the first message of a number creates its conversation and the message, and opens the window", async () => {
    const result = await record({
      providerId: "wamid.A",
      body: "Hola, ¿hay hueco el lunes?",
      preview: "Hola, ¿hay hueco el lunes?",
      profileName: "Ana López",
      contactId: CONTACT,
      sentAt: "2026-12-07T10:00:00Z",
    });
    expect(result.inserted).toBe(true);

    const c = await conversation();
    expect(c).toMatchObject({
      id: result.conversation_id,
      phone: PHONE,
      contact_id: CONTACT,
      profile_name: "Ana López",
      status: "open",
      handler: "team",
      last_message_preview: "Hola, ¿hay hueco el lunes?",
      last_message_direction: "in",
      unread_count: 1,
      alerted_at: null,
    });
    expect(iso(c.last_inbound_at)).toBe("2026-12-07T10:00:00.000Z");
    expect(iso(c.last_message_at)).toBe("2026-12-07T10:00:00.000Z");
    expect(iso(c.unanswered_since)).toBe("2026-12-07T10:00:00.000Z");

    const messages = await rows<Record<string, unknown>>(
      "SELECT * FROM whatsapp_messages",
    );
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      id: result.message_id,
      conversation_id: result.conversation_id,
      direction: "in",
      author: "client",
      author_user_id: null,
      kind: "text",
      body: "Hola, ¿hay hueco el lunes?",
      media: null,
      provider_id: "wamid.A",
      reply_to_provider_id: null,
      status: "received",
      error: null,
    });
    expect(iso(messages[0]?.sent_at as Date)).toBe("2026-12-07T10:00:00.000Z");
  });

  test("a file's media and a reply's id are stored as given", async () => {
    const media = {
      path: null,
      mime: "image/jpeg",
      size: null,
      sha256: null,
      filename: null,
      metaMediaId: "1234567890",
      state: "pending",
    };
    await record({
      kind: "image",
      body: null,
      media,
      replyTo: "wamid.PREVIOUS",
    });
    const [message] = await rows<{
      media: unknown;
      reply_to_provider_id: string;
      body: string | null;
    }>("SELECT media, reply_to_provider_id, body FROM whatsapp_messages");
    expect(message).toEqual({
      media,
      reply_to_provider_id: "wamid.PREVIOUS",
      body: null,
    });
  });

  test("the same message twice counts once and changes nothing, the second time", async () => {
    const first = await record({ providerId: "wamid.A", preview: "primero" });
    const before = await conversation();

    const again = await record({
      providerId: "wamid.A",
      body: "otro texto",
      preview: "otro preview",
      profileName: "Otro Nombre",
      contactId: CONTACT,
      sentAt: "2026-12-07T11:00:00Z",
    });
    expect(again).toEqual({
      conversation_id: first.conversation_id,
      message_id: first.message_id,
      inserted: false,
    });

    const after = await conversation();
    expect(after).toEqual(before);
    expect(after.unread_count).toBe(1);
    expect(await rows("SELECT id FROM whatsapp_messages")).toHaveLength(1);
    expect(
      (await rows<{ body: string }>("SELECT body FROM whatsapp_messages"))[0]
        ?.body,
    ).toBe("Hola");
  });

  test("a delivery that loses the race to another of the same message counts nothing and answers with the winner's row", async () => {
    // PGlite is one session, so the race is staged: a trigger inserts the
    // competing delivery just before the function's own insert, which then
    // finds the id taken (the branch after the first check).
    await db.exec(`
      CREATE FUNCTION compete() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF pg_trigger_depth() = 1 AND NEW.provider_id = 'wamid.RACE'
           AND NOT EXISTS (SELECT 1 FROM whatsapp_messages WHERE provider_id = 'wamid.RACE') THEN
          INSERT INTO whatsapp_messages (conversation_id, direction, author, kind, body, provider_id, status)
          VALUES (NEW.conversation_id, 'in', 'client', 'text', 'del otro', 'wamid.RACE', 'received');
        END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER compete BEFORE INSERT ON whatsapp_messages
        FOR EACH ROW EXECUTE FUNCTION compete();
    `);
    try {
      const result = await record({ providerId: "wamid.RACE", body: "mio" });
      const [winner] = await rows<{ id: string; body: string }>(
        "SELECT id, body FROM whatsapp_messages WHERE provider_id = 'wamid.RACE'",
      );
      expect(result).toEqual({
        conversation_id: (await conversation()).id,
        message_id: winner?.id as string,
        inserted: false,
      });
      expect(winner?.body).toBe("del otro");
      expect(await rows("SELECT id FROM whatsapp_messages")).toHaveLength(1);
      // The counters belong to the delivery that recorded it, not to this one.
      expect((await conversation()).unread_count).toBe(0);
    } finally {
      await db.exec(
        "DROP TRIGGER compete ON whatsapp_messages; DROP FUNCTION compete()",
      );
    }
  });

  test("the webhook finds it by the names of its eleven arguments, and the optional ones default", async () => {
    // PostgREST resolves a function by the argument names it is sent: these
    // are the names the webhook must use, pinned here.
    const [proc] = await rows<{
      names: string[];
      returns: string;
      defaults: number;
    }>(
      `SELECT proargnames AS names, pronargdefaults AS defaults,
              pg_get_function_result(oid) AS returns
         FROM pg_proc WHERE oid = '${SIGNATURE}'::regprocedure`,
    );
    expect(proc?.names.slice(0, 11)).toEqual([
      "p_phone",
      "p_provider_id",
      "p_kind",
      "p_body",
      "p_media",
      "p_reply_to_provider_id",
      "p_profile_name",
      "p_contact_id",
      "p_sent_at",
      "p_preview",
      "p_contact_resolved",
    ]);
    expect(proc?.defaults).toBe(8);
    expect(proc?.returns).toBe(
      "TABLE(conversation_id uuid, message_id uuid, inserted boolean)",
    );

    // Named, with only what is required: it is found and recorded.
    const [result] = await as("service_role", () =>
      rows<Recorded>(
        "SELECT * FROM public.record_whatsapp_inbound(p_phone => $1, p_provider_id => $2, p_kind => $3)",
        [PHONE, "wamid.NAMED", "unsupported"],
      ),
    );
    expect(result?.inserted).toBe(true);
    const c = await conversation();
    expect(c.unread_count).toBe(1);
    expect(c.last_message_preview).toBe("");
    expect(c.last_inbound_at).not.toBeNull();
  });

  test("another message adds to the unread count and moves the list's line, but the wait keeps its start", async () => {
    await record({
      providerId: "wamid.A",
      preview: "uno",
      sentAt: "2026-12-07T10:00:00Z",
    });
    await record({
      providerId: "wamid.B",
      preview: "dos",
      sentAt: "2026-12-07T10:05:00Z",
    });
    const c = await conversation();
    expect(c.unread_count).toBe(2);
    expect(c.last_message_preview).toBe("dos");
    expect(iso(c.last_message_at)).toBe("2026-12-07T10:05:00.000Z");
    expect(iso(c.last_inbound_at)).toBe("2026-12-07T10:05:00.000Z");
    expect(iso(c.unanswered_since)).toBe("2026-12-07T10:00:00.000Z");
    expect(await rows("SELECT id FROM whatsapp_messages")).toHaveLength(2);
  });

  test("a message that arrives late never shortens the window nor puts an older line on the list", async () => {
    await record({
      providerId: "wamid.NEW",
      preview: "nuevo",
      sentAt: "2026-12-07T10:30:00Z",
    });
    await record({
      providerId: "wamid.OLD",
      preview: "viejo",
      sentAt: "2026-12-07T10:00:00Z",
    });
    const c = await conversation();
    expect(c.unread_count).toBe(2);
    expect(c.last_message_preview).toBe("nuevo");
    expect(c.last_message_direction).toBe("in");
    expect(iso(c.last_inbound_at)).toBe("2026-12-07T10:30:00.000Z");
    expect(iso(c.last_message_at)).toBe("2026-12-07T10:30:00.000Z");
    // The first thing she wrote that nobody answered is the older one.
    expect(iso(c.unanswered_since)).toBe("2026-12-07T10:00:00.000Z");
  });

  test("a reaction is stored and shown on the list, but it is nothing to answer: no unread, no wait, no alert, no reopening, no window", async () => {
    await record({
      providerId: "wamid.A",
      preview: "uno",
      sentAt: "2026-12-07T10:00:00Z",
    });
    // The team answered and closed it; an old alert is still on the row.
    await db.exec(
      "UPDATE whatsapp_conversations SET status = 'closed', unread_count = 0, unanswered_since = NULL, alerted_at = '2026-12-07T10:20:00Z'",
    );
    const reacted = await record({
      providerId: "wamid.R",
      kind: "reaction",
      body: "👍",
      preview: "Reacción: 👍",
      sentAt: "2026-12-07T10:30:00Z",
    });
    expect(reacted.inserted).toBe(true);
    const c = await conversation();
    expect(c.status).toBe("closed");
    expect(c.unread_count).toBe(0);
    expect(c.unanswered_since).toBeNull();
    expect(iso(c.alerted_at)).toBe("2026-12-07T10:20:00.000Z");
    // Her last MESSAGE is still the first one: the window counts from it.
    expect(iso(c.last_inbound_at)).toBe("2026-12-07T10:00:00.000Z");
    // The list's line is the reaction's, and the message is in the thread.
    expect(c.last_message_preview).toBe("Reacción: 👍");
    expect(iso(c.last_message_at)).toBe("2026-12-07T10:30:00.000Z");
    expect(
      await rows("SELECT kind FROM whatsapp_messages ORDER BY provider_id"),
    ).toEqual([{ kind: "text" }, { kind: "reaction" }]);
    // Delivered again, it is still one.
    expect(
      (await record({ providerId: "wamid.R", kind: "reaction", body: "👍" }))
        .inserted,
    ).toBe(false);
  });

  test("a reaction from a number that never wrote makes a conversation with no window, nothing unread and nothing to answer", async () => {
    await record({
      providerId: "wamid.R",
      kind: "reaction",
      body: "❤️",
      preview: "Reacción: ❤️",
      sentAt: "2026-12-07T10:00:00Z",
    });
    const c = await conversation();
    expect(c.status).toBe("open");
    expect(c.unread_count).toBe(0);
    expect(c.unanswered_since).toBeNull();
    expect(c.last_inbound_at).toBeNull();
    expect(c.last_message_preview).toBe("Reacción: ❤️");
  });

  test("numbers do not share a conversation, and two messages of a new number make one", async () => {
    await record({ phone: "+34600000001", providerId: "wamid.1" });
    await record({ phone: "+34600000002", providerId: "wamid.2" });
    await record({ phone: "+34600000002", providerId: "wamid.3" });
    expect(
      await rows(
        "SELECT phone, unread_count FROM whatsapp_conversations ORDER BY phone",
      ),
    ).toEqual([
      { phone: "+34600000001", unread_count: 1 },
      { phone: "+34600000002", unread_count: 2 },
    ]);
  });

  test("what is known about her is gained, never wiped by an empty value", async () => {
    await record({
      providerId: "wamid.A",
      profileName: "Ana López",
      contactId: CONTACT,
    });
    await record({
      providerId: "wamid.B",
      profileName: null,
      contactId: null,
    });
    await record({
      providerId: "wamid.C",
      profileName: "   ",
      contactId: null,
    });
    expect(await conversation()).toMatchObject({
      profile_name: "Ana López",
      contact_id: CONTACT,
    });
    await record({ providerId: "wamid.D", profileName: "Ana L." });
    expect((await conversation()).profile_name).toBe("Ana L.");
  });

  describe("the link to a contact follows the look-up the webhook made", () => {
    const OTHER = "33333333-3333-4333-8333-333333333333";

    test("a look-up that found nobody (or several) unlinks the conversation; one that could not be made leaves the link alone", async () => {
      await record({ providerId: "wamid.A", contactId: CONTACT });
      expect((await conversation()).contact_id).toBe(CONTACT);

      // The contacts could not be read: not a word about who owns the number.
      await record({
        providerId: "wamid.B",
        contactId: null,
        contactResolved: false,
      });
      expect((await conversation()).contact_id).toBe(CONTACT);

      // They were read and nobody (or two people) has the number now: unlinked.
      await record({
        providerId: "wamid.C",
        contactId: null,
        contactResolved: true,
      });
      expect((await conversation()).contact_id).toBeNull();

      // And a look-up that found one links again.
      await record({
        providerId: "wamid.D",
        contactId: CONTACT,
        contactResolved: true,
      });
      expect((await conversation()).contact_id).toBe(CONTACT);
    });

    test("a number that is another contact's now moves the link, resolved or not", async () => {
      await db.exec(`INSERT INTO contacts VALUES ('${OTHER}', 'Berta')`);
      await record({ providerId: "wamid.A", contactId: CONTACT });
      await record({
        providerId: "wamid.B",
        contactId: OTHER,
        contactResolved: true,
      });
      expect((await conversation()).contact_id).toBe(OTHER);
      await record({ providerId: "wamid.C", contactId: CONTACT });
      expect((await conversation()).contact_id).toBe(CONTACT);
    });

    test("a message already recorded changes nothing, the link included", async () => {
      await record({ providerId: "wamid.A", contactId: CONTACT });
      const again = await record({
        providerId: "wamid.A",
        contactId: null,
        contactResolved: true,
      });
      expect(again.inserted).toBe(false);
      expect((await conversation()).contact_id).toBe(CONTACT);
    });

    test("a call that leaves the flag out is the old one: nothing is wiped", async () => {
      await record({ providerId: "wamid.A", contactId: CONTACT });
      await as("service_role", () =>
        rows(
          "SELECT * FROM public.record_whatsapp_inbound(p_phone => $1, p_provider_id => $2, p_kind => $3)",
          [PHONE, "wamid.B", "text"],
        ),
      );
      expect((await conversation()).contact_id).toBe(CONTACT);
    });
  });

  test("a contact that is deleted leaves the conversation, unlinked; a deleted conversation takes its messages", async () => {
    await record({ contactId: CONTACT });
    await db.exec(`DELETE FROM contacts WHERE id = '${CONTACT}'`);
    expect((await conversation()).contact_id).toBeNull();

    await db.exec("DELETE FROM whatsapp_conversations");
    expect(await rows("SELECT id FROM whatsapp_messages")).toEqual([]);
  });

  test("a closed conversation is reopened by a new message, which starts a new wait", async () => {
    await record({ providerId: "wamid.A", sentAt: "2026-12-07T10:00:00Z" });
    await db.exec(
      "UPDATE whatsapp_conversations SET status = 'closed', unread_count = 0, unanswered_since = NULL, alerted_at = NULL",
    );
    await record({ providerId: "wamid.B", sentAt: "2026-12-07T15:00:00Z" });
    const c = await conversation();
    expect(c.status).toBe("open");
    expect(c.unread_count).toBe(1);
    expect(iso(c.unanswered_since)).toBe("2026-12-07T15:00:00.000Z");
  });

  test("the office's alert is kept while the wait goes on, and forgotten when a new wait starts", async () => {
    await record({ providerId: "wamid.A", sentAt: "2026-12-07T10:00:00Z" });
    await db.exec("UPDATE whatsapp_conversations SET alerted_at = now()");
    await record({ providerId: "wamid.B", sentAt: "2026-12-07T10:10:00Z" });
    expect((await conversation()).alerted_at).not.toBeNull();

    // Answered: the wait and its alert are cleared by the answer.
    await db.exec(
      "UPDATE whatsapp_conversations SET unanswered_since = NULL, unread_count = 0",
    );
    await record({ providerId: "wamid.C", sentAt: "2026-12-07T12:00:00Z" });
    const c = await conversation();
    expect(c.alerted_at).toBeNull();
    expect(iso(c.unanswered_since)).toBe("2026-12-07T12:00:00.000Z");

    // A stale alert left beside a cleared wait is not carried over either.
    await db.exec(
      "UPDATE whatsapp_conversations SET unanswered_since = NULL, alerted_at = now()",
    );
    await record({ providerId: "wamid.D", sentAt: "2026-12-07T13:00:00Z" });
    expect((await conversation()).alerted_at).toBeNull();
  });

  test("a time that was not given is now", async () => {
    await record({ sentAt: null });
    const c = await conversation();
    expect(
      Math.abs((c.last_inbound_at as Date).getTime() - Date.now()),
    ).toBeLessThan(60_000);
  });

  test("a body and a preview that are too long are cut, not refused: no odd message may be lost", async () => {
    await record({ body: "x".repeat(5000), preview: "y".repeat(500) });
    const c = await conversation();
    expect(c.last_message_preview).toHaveLength(200);
    const [message] = await rows<{ length: number }>(
      "SELECT char_length(body) AS length FROM whatsapp_messages",
    );
    expect(message?.length).toBe(4096);
  });

  test("a missing preview is an empty line, not a failure", async () => {
    await record({ preview: null });
    expect((await conversation()).last_message_preview).toBe("");
  });

  test("a message the tables refuse leaves nothing behind, not even the conversation", async () => {
    for (const bad of [
      { kind: "hologram" },
      { phone: "34600112233" },
      { phone: "+3460" },
      { phone: "+34 600 112 233" },
    ]) {
      expect(await sqlstate(() => record(bad))).not.toBe("none");
    }
    expect(await rows("SELECT id FROM whatsapp_conversations")).toEqual([]);
    expect(await rows("SELECT id FROM whatsapp_messages")).toEqual([]);
  });
});

describe("the tables' own rules", () => {
  async function conversationId(): Promise<string> {
    return (await record()).conversation_id;
  }

  const insert = (id: string, values: string) =>
    sqlstate(() =>
      db.query(
        `INSERT INTO whatsapp_messages (conversation_id, ${values.split("|")[0]}) VALUES ('${id}', ${values.split("|")[1]})`,
      ),
    );

  test("a number is E.164 and one conversation each", async () => {
    for (const phone of [
      "600112233",
      "+34",
      "+3460011223344556",
      "+34 600",
      "+34abc00112233",
    ]) {
      expect(
        await sqlstate(() =>
          db.query("INSERT INTO whatsapp_conversations (phone) VALUES ($1)", [
            phone,
          ]),
        ),
      ).toBe("23514");
    }
    await record();
    expect(
      await sqlstate(() =>
        db.query("INSERT INTO whatsapp_conversations (phone) VALUES ($1)", [
          PHONE,
        ]),
      ),
    ).toBe("23505");
  });

  test("the vocabularies are closed", async () => {
    const id = await conversationId();
    const good =
      "direction, author, kind, status|'out', 'team', 'text', 'sent'";
    expect(await insert(id, good)).toBe("none");
    for (const bad of [
      "direction, author, kind, status|'sideways', 'team', 'text', 'sent'",
      "direction, author, kind, status|'out', 'robot', 'text', 'sent'",
      "direction, author, kind, status|'out', 'team', 'hologram', 'sent'",
      "direction, author, kind, status|'out', 'team', 'text', 'lost'",
    ]) {
      expect(await insert(id, bad)).toBe("23514");
    }
    expect(
      await sqlstate(() =>
        db.query("UPDATE whatsapp_conversations SET status = 'archived'"),
      ),
    ).toBe("23514");
    expect(
      await sqlstate(() =>
        db.query("UPDATE whatsapp_conversations SET handler = 'robot'"),
      ),
    ).toBe("23514");
    expect(
      await sqlstate(() =>
        db.query("UPDATE whatsapp_conversations SET unread_count = -1"),
      ),
    ).toBe("23514");
  });

  test("a message that is sent has no wamid yet: several rows may wait without one, but one wamid is one message", async () => {
    const id = await conversationId();
    const outgoing =
      "direction, author, kind, status|'out', 'team', 'text', 'sending'";
    expect(await insert(id, outgoing)).toBe("none");
    expect(await insert(id, outgoing)).toBe("none");
    const withId =
      "direction, author, kind, status, provider_id|'out', 'team', 'text', 'sent', 'wamid.OUT'";
    expect(await insert(id, withId)).toBe("none");
    expect(await insert(id, withId)).toBe("23505");
  });

  test("media is an object, and the text has a ceiling", async () => {
    const id = await conversationId();
    expect(
      await insert(
        id,
        "direction, author, kind, status, media|'in', 'client', 'image', 'received', '[1]'::jsonb",
      ),
    ).toBe("23514");
    expect(
      await insert(
        id,
        "direction, author, kind, status, media|'in', 'client', 'image', 'received', '\"x\"'::jsonb",
      ),
    ).toBe("23514");
    expect(
      await insert(
        id,
        "direction, author, kind, status, body|'in', 'client', 'text', 'received', repeat('x', 4097)",
      ),
    ).toBe("23514");
    expect(
      await insert(
        id,
        "direction, author, kind, status, body|'in', 'client', 'text', 'received', repeat('x', 4096)",
      ),
    ).toBe("none");
  });

  test("the administrator who answered is kept by reference and forgotten, not deleted with, when the account goes", async () => {
    const id = await conversationId();
    await db.exec(
      `INSERT INTO whatsapp_messages (conversation_id, direction, author, author_user_id, kind, status)
       VALUES ('${id}', 'out', 'team', '${USER}', 'text', 'sent')`,
    );
    expect(
      await sqlstate(() =>
        db.query(
          `INSERT INTO whatsapp_messages (conversation_id, direction, author, author_user_id, kind, status)
           VALUES ('${id}', 'out', 'team', '33333333-3333-4333-8333-333333333333', 'text', 'sent')`,
        ),
      ),
    ).toBe("23503");
    await db.exec(`DELETE FROM auth.users WHERE id = '${USER}'`);
    expect(
      await rows(
        "SELECT author_user_id FROM whatsapp_messages WHERE author = 'team'",
      ),
    ).toEqual([{ author_user_id: null }]);
    await db.exec(`INSERT INTO auth.users VALUES ('${USER}')`);
  });

  test("a file still to be copied is found by an index made for it", async () => {
    const id = await conversationId();
    await db.exec(
      `INSERT INTO whatsapp_messages (conversation_id, direction, author, kind, status, media)
       VALUES ('${id}', 'in', 'client', 'image', 'received', '{"state":"pending","metaMediaId":"1"}'),
              ('${id}', 'in', 'client', 'image', 'received', '{"state":"stored","metaMediaId":"2"}')`,
    );
    expect(
      await rows(
        "SELECT media ->> 'metaMediaId' AS id FROM whatsapp_messages WHERE (media ->> 'state') = 'pending'",
      ),
    ).toEqual([{ id: "1" }]);
    expect(
      (
        await rows<{ indexdef: string }>(
          "SELECT indexdef FROM pg_indexes WHERE indexname = 'whatsapp_messages_pending_media_idx'",
        )
      )[0]?.indexdef,
    ).toContain("pending");
  });
});
