import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";

/**
 * `insforge/migrations/20261207_whatsapp_agent.sql`, applied as it is (twice:
 * it can be run again) to a Postgres in memory. The roles are the live ones'
 * stand-ins: `anon` and `authenticated` hold SELECT, INSERT, UPDATE and
 * DELETE on every new table (the schema's default privileges, as the
 * migration's own comments describe), `service_role` BYPASSRLS and NO default
 * privilege at all, so what it can do is only what the file GRANTs.
 *
 * What cannot be shown here: the live database's own state (the migration is
 * not applied) and two transactions racing for one key (PGlite is a single
 * session; the unique constraints are what decide, and they are what is tested).
 */
const FILE = join(
  import.meta.dir,
  "..",
  "..",
  "..",
  "..",
  "insforge",
  "migrations",
  "20261207_whatsapp_agent.sql",
);
const source = readFileSync(FILE, "utf8");

/** The file as a client would send it: no comment line and no BEGIN/COMMIT. */
const sent = source
  .split("\n")
  .filter((line) => !line.startsWith("--") && !/^(BEGIN|COMMIT);$/.test(line))
  .join("\n");

const TABLES = [
  "whatsapp_agent_prompts",
  "whatsapp_agent_playground_sessions",
  "whatsapp_agent_feedback",
] as const;

const ADMIN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CONTACT = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

let db: PGlite;

/** Roles and default privileges as the live database has them. */
async function newDatabase(): Promise<PGlite> {
  const fresh = new PGlite();
  await fresh.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE ROLE app_owner NOLOGIN;
    GRANT ALL ON SCHEMA public TO app_owner;
    GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA public
      GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO anon, authenticated;
    SET ROLE app_owner;
  `);
  return fresh;
}

async function q<T = Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  return (await db.query<T>(sql, params)).rows;
}

/** The SQLSTATE a statement fails with, "none" if it does not. */
async function sqlstate(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
    return "none";
  } catch (error) {
    return (error as { code?: string }).code ?? "no code";
  }
}

/** Runs as one of the roles, and always comes back to the owner. */
async function as<T>(
  role: "anon" | "authenticated" | "service_role",
  run: () => Promise<T>,
): Promise<T> {
  await db.exec(`RESET ROLE; SET ROLE ${role}`);
  try {
    return await run();
  } finally {
    await db.exec("RESET ROLE; SET ROLE app_owner");
  }
}

let serial = 0;
const nextVersion = () => ++serial;

function insertPrompt(over: Record<string, unknown> = {}) {
  const row = {
    version: nextVersion(),
    body: "texto",
    status: "draft",
    published_at: null,
    ...over,
  };
  return q(
    `INSERT INTO whatsapp_agent_prompts (version, body, status, published_at)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [row.version, row.body, row.status, row.published_at],
  );
}

function insertSession(over: Record<string, unknown> = {}) {
  const row = {
    persona: { kind: "fictional" } as unknown,
    transcript: [] as unknown,
    prompt_source: "draft",
    cost_cents: 0,
    turns: 0,
    ...over,
  };
  return q<{ id: string }>(
    `INSERT INTO whatsapp_agent_playground_sessions
       (created_by, prompt_version, prompt_source, prompt_hash, persona, transcript, turns, cost_cents)
     VALUES ($1, 1, $2, 'abc123', $3::jsonb, $4::jsonb, $5, $6) RETURNING id`,
    [
      ADMIN,
      row.prompt_source,
      JSON.stringify(row.persona),
      JSON.stringify(row.transcript),
      row.turns,
      row.cost_cents,
    ],
  );
}

function insertFeedback(over: Record<string, unknown> = {}) {
  const row = {
    session_id: crypto.randomUUID(),
    message_index: 1,
    rating: "good",
    expected_text: null,
    reason: null,
    note: null,
    context: { transcript: [] } as unknown,
    source: "playground",
    status: "open",
    created_by: ADMIN,
    ...over,
  };
  return q(
    `INSERT INTO whatsapp_agent_feedback
       (session_id, message_index, rating, expected_text, reason, note, prompt_version, context, source, status, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, 1, $7::jsonb, $8, $9, $10) RETURNING id`,
    [
      row.session_id,
      row.message_index,
      row.rating,
      row.expected_text,
      row.reason,
      row.note,
      JSON.stringify(row.context),
      row.source,
      row.status,
      row.created_by,
    ],
  );
}

beforeAll(async () => {
  db = await newDatabase();
  await db.exec(sent);
  await db.exec(sent);
}, 60_000);

afterAll(async () => {
  await db.close();
});

describe("the file", () => {
  test("says on its first line whether it was applied", () => {
    expect(source.split("\n")[0]).toMatch(
      /^-- (NOT APPLIED YET|APPLIED to the live database on 2026-\d\d-\d\d)/,
    );
    // Today it is not applied, and nothing in this branch applies it.
    expect(source.split("\n")[0]).toBe("-- NOT APPLIED YET");
  });

  test("creates no function, no policy and no extension", () => {
    expect(sent).not.toMatch(/CREATE\s+(OR\s+REPLACE\s+)?FUNCTION/i);
    expect(sent).not.toMatch(/CREATE\s+POLICY/i);
    expect(sent).not.toMatch(/CREATE\s+EXTENSION/i);
    expect(sent).not.toMatch(/SECURITY\s+DEFINER/i);
  });

  test("has a rollback block that drops all three tables", () => {
    const drops = source
      .split("\n")
      .filter((line) => /^--\s+DROP TABLE IF EXISTS public\./.test(line));
    expect(drops).toHaveLength(TABLES.length);
    for (const table of TABLES) {
      expect(drops.some((line) => line.includes(`public.${table};`))).toBe(
        true,
      );
    }
  });

  test("the rollback block, run, takes the tables away", async () => {
    const other = await newDatabase();
    try {
      await other.exec(sent);
      const rollback = source
        .split("\n")
        .filter((line) => /^--\s+DROP TABLE IF EXISTS/.test(line))
        .map((line) => line.replace(/^--\s+/, ""))
        .join("\n");
      await other.exec(rollback);
      const left = await other.query(
        `SELECT relname FROM pg_class
         WHERE relnamespace = 'public'::regnamespace AND relname LIKE 'whatsapp_agent_%'`,
      );
      expect(left.rows).toEqual([]);
    } finally {
      await other.close();
    }
  });

  test("can be applied again without touching what is there", async () => {
    const [{ id }] = await insertPrompt({ body: "se queda" });
    await db.exec(sent);
    const rows = await q(
      "SELECT body FROM whatsapp_agent_prompts WHERE id = $1",
      [id],
    );
    expect(rows).toEqual([{ body: "se queda" }]);
  });
});

describe("row level security and the roles' privileges", () => {
  test("RLS is on in all three and there is no policy", async () => {
    const rls = await q<{ relname: string; relrowsecurity: boolean }>(
      `SELECT relname, relrowsecurity FROM pg_class
       WHERE relnamespace = 'public'::regnamespace AND relname LIKE 'whatsapp_agent_%'
         AND relkind = 'r' ORDER BY 1`,
    );
    expect(rls.map((r) => r.relname)).toEqual([...TABLES].sort());
    expect(rls.every((r) => r.relrowsecurity)).toBe(true);
    expect(
      await q(
        `SELECT policyname FROM pg_policies WHERE tablename LIKE 'whatsapp_agent_%'`,
      ),
    ).toEqual([]);
  });

  test("the browser's roles cannot write a table and the service role can", async () => {
    for (const table of TABLES) {
      const rows = await q<{
        role: string;
        can_insert: boolean;
        can_update: boolean;
        can_delete: boolean;
      }>(
        `SELECT r.rolname AS role,
                has_table_privilege(r.rolname, $1, 'INSERT') AS can_insert,
                has_table_privilege(r.rolname, $1, 'UPDATE') AS can_update,
                has_table_privilege(r.rolname, $1, 'DELETE') AS can_delete
         FROM (VALUES ('anon'), ('authenticated'), ('service_role')) AS r(rolname)
         ORDER BY 1`,
        [`public.${table}`],
      );
      expect(rows).toEqual([
        {
          role: "anon",
          can_insert: false,
          can_update: false,
          can_delete: false,
        },
        {
          role: "authenticated",
          can_insert: false,
          can_update: false,
          can_delete: false,
        },
        {
          role: "service_role",
          can_insert: true,
          can_update: true,
          can_delete: true,
        },
      ]);
    }
  });

  test("with rows in every table, a browser role reads none and writes none", async () => {
    await insertPrompt({ body: "visible solo al servidor" });
    const [{ id }] = await insertSession();
    await insertFeedback({ session_id: id });

    for (const role of ["anon", "authenticated"] as const) {
      for (const table of TABLES) {
        expect(await as(role, () => q(`SELECT * FROM ${table}`))).toEqual([]);
        for (const write of [
          `INSERT INTO ${table} DEFAULT VALUES`,
          `UPDATE ${table} SET created_at = now()`,
          `DELETE FROM ${table}`,
        ]) {
          expect(await sqlstate(() => as(role, () => db.exec(write)))).toBe(
            "42501",
          );
        }
      }
    }
  });

  test("the service role reads, writes, updates and deletes", async () => {
    await as("service_role", async () => {
      const [{ id }] = await q<{ id: string }>(
        `INSERT INTO whatsapp_agent_prompts (version, body) VALUES ($1, 'x') RETURNING id`,
        [nextVersion()],
      );
      await q(`UPDATE whatsapp_agent_prompts SET body = 'y' WHERE id = $1`, [
        id,
      ]);
      expect(
        await q(`SELECT body FROM whatsapp_agent_prompts WHERE id = $1`, [id]),
      ).toEqual([{ body: "y" }]);
      await q(`DELETE FROM whatsapp_agent_prompts WHERE id = $1`, [id]);

      const [session] = await q<{ id: string }>(
        `INSERT INTO whatsapp_agent_playground_sessions
           (created_by, prompt_version, prompt_source, prompt_hash, persona)
         VALUES ($1, 1, 'draft', 'h', '{"kind":"fictional"}') RETURNING id`,
        [ADMIN],
      );
      await q(
        `INSERT INTO whatsapp_agent_feedback
           (session_id, message_index, rating, prompt_version, context, created_by)
         VALUES ($1, 0, 'good', 1, '{}', $2)`,
        [session!.id, ADMIN],
      );
      await q(`DELETE FROM whatsapp_agent_feedback`);
      await q(`DELETE FROM whatsapp_agent_playground_sessions`);
    });
  });
});

describe("whatsapp_agent_prompts", () => {
  test("a draft has the defaults of a draft", async () => {
    const [{ id }] = await insertPrompt();
    const [row] = await q<Record<string, unknown>>(
      "SELECT status, published_at, note, created_by FROM whatsapp_agent_prompts WHERE id = $1",
      [id],
    );
    expect(row).toEqual({
      status: "draft",
      published_at: null,
      note: null,
      created_by: null,
    });
  });

  test("a version number is used once", async () => {
    await insertPrompt({ version: 900 });
    expect(await sqlstate(() => insertPrompt({ version: 900 }))).toBe("23505");
  });

  test("the version starts at 1", async () => {
    expect(await sqlstate(() => insertPrompt({ version: 0 }))).toBe("23514");
  });

  test("the body is 1 to 20000 characters", async () => {
    expect(
      await sqlstate(() => insertPrompt({ body: "x".repeat(20000) })),
    ).toBe("none");
    expect(
      await sqlstate(() => insertPrompt({ body: "x".repeat(20001) })),
    ).toBe("23514");
    expect(await sqlstate(() => insertPrompt({ body: "" }))).toBe("23514");
    expect(await sqlstate(() => insertPrompt({ body: "  \n " }))).toBe("23514");
  });

  test("the status is one of three", async () => {
    expect(await sqlstate(() => insertPrompt({ status: "live" }))).toBe(
      "23514",
    );
    expect(
      await sqlstate(() =>
        insertPrompt({ status: "archived", published_at: null }),
      ),
    ).toBe("none");
  });

  test("a published prompt says when, and a draft has no such date", async () => {
    expect(
      await sqlstate(() =>
        insertPrompt({ status: "published", published_at: null }),
      ),
    ).toBe("23514");
    expect(
      await sqlstate(() =>
        insertPrompt({
          status: "published",
          published_at: "2026-12-07T10:00:00Z",
        }),
      ),
    ).toBe("none");
    expect(
      await sqlstate(() =>
        insertPrompt({ status: "draft", published_at: "2026-12-07T10:00:00Z" }),
      ),
    ).toBe("23514");
    // An archived one that was live keeps the date it was.
    expect(
      await sqlstate(() =>
        insertPrompt({
          status: "archived",
          published_at: "2026-12-01T10:00:00Z",
        }),
      ),
    ).toBe("none");
  });

  test("the note is at most 500 characters", async () => {
    const note = (n: number) =>
      q(
        "INSERT INTO whatsapp_agent_prompts (version, body, note) VALUES ($1, 'x', $2)",
        [nextVersion(), "n".repeat(n)],
      );
    expect(await sqlstate(() => note(500))).toBe("none");
    expect(await sqlstate(() => note(501))).toBe("23514");
  });

  test("there is no unique index on the published status: the live prompt is the highest published version", async () => {
    const at = "2026-12-07T10:00:00Z";
    expect(
      await sqlstate(async () => {
        await insertPrompt({ status: "published", published_at: at });
        await insertPrompt({ status: "published", published_at: at });
      }),
    ).toBe("none");
  });
});

describe("whatsapp_agent_playground_sessions", () => {
  test("a new session starts empty and free", async () => {
    const [{ id }] = await insertSession();
    const [row] = await q<Record<string, unknown>>(
      `SELECT turns, cost_cents::text AS cost, transcript FROM whatsapp_agent_playground_sessions WHERE id = $1`,
      [id],
    );
    expect(row).toEqual({ turns: 0, cost: "0", transcript: [] });
  });

  test("the persona is a fictional one or a contact with a uuid", async () => {
    const withPersona = (persona: unknown) => insertSession({ persona });
    expect(await sqlstate(() => withPersona({ kind: "fictional" }))).toBe(
      "none",
    );
    expect(
      await sqlstate(() =>
        withPersona({ kind: "contact", contact_id: CONTACT }),
      ),
    ).toBe("none");
    for (const bad of [
      { kind: "contact" },
      { kind: "contact", contact_id: "not-a-uuid" },
      { kind: "contact", contact_id: 42 },
      { kind: "fictional", contact_id: CONTACT },
      { kind: "somebody" },
      {},
      [],
      "fictional",
    ]) {
      expect(await sqlstate(() => withPersona(bad))).toBe("23514");
    }
  });

  test("the transcript is an array", async () => {
    expect(
      await sqlstate(() => insertSession({ transcript: { not: "array" } })),
    ).toBe("23514");
    expect(
      await sqlstate(() =>
        insertSession({
          transcript: [{ index: 0, role: "client", text: "hola" }],
        }),
      ),
    ).toBe("none");
  });

  test("the prompt came from the draft or the published text", async () => {
    expect(await sqlstate(() => insertSession({ prompt_source: "x" }))).toBe(
      "23514",
    );
    expect(
      await sqlstate(() => insertSession({ prompt_source: "published" })),
    ).toBe("none");
  });

  test("the cost keeps fractions of a cent and is never negative", async () => {
    const [{ id }] = await insertSession({ cost_cents: 1.7385, turns: 3 });
    const [row] = await q<{ cost: string }>(
      `SELECT cost_cents::text AS cost FROM whatsapp_agent_playground_sessions WHERE id = $1`,
      [id],
    );
    expect(row?.cost).toBe("1.7385");
    expect(await sqlstate(() => insertSession({ cost_cents: -0.1 }))).toBe(
      "23514",
    );
    expect(await sqlstate(() => insertSession({ turns: -1 }))).toBe("23514");
  });
});

describe("whatsapp_agent_feedback", () => {
  test("a «Bien» needs nothing else", async () => {
    expect(await sqlstate(() => insertFeedback({ rating: "good" }))).toBe(
      "none",
    );
  });

  test("a «Mal» must say what it should have said", async () => {
    expect(await sqlstate(() => insertFeedback({ rating: "bad" }))).toBe(
      "23514",
    );
    expect(
      await sqlstate(() =>
        insertFeedback({ rating: "bad", expected_text: "   " }),
      ),
    ).toBe("23514");
    expect(
      await sqlstate(() =>
        insertFeedback({
          rating: "bad",
          expected_text: "Tendría que haber pasado a una persona.",
          reason: "should_hand_off",
        }),
      ),
    ).toBe("none");
  });

  test("what it should have said is at most 2000 characters", async () => {
    const bad = (n: number) =>
      insertFeedback({ rating: "bad", expected_text: "e".repeat(n) });
    expect(await sqlstate(() => bad(2000))).toBe("none");
    expect(await sqlstate(() => bad(2001))).toBe("23514");
  });

  test("the note and the reason have their limits", async () => {
    expect(
      await sqlstate(() => insertFeedback({ note: "n".repeat(2000) })),
    ).toBe("none");
    expect(
      await sqlstate(() => insertFeedback({ note: "n".repeat(2001) })),
    ).toBe("23514");
    expect(await sqlstate(() => insertFeedback({ reason: "" }))).toBe("23514");
    expect(
      await sqlstate(() => insertFeedback({ reason: "r".repeat(41) })),
    ).toBe("23514");
  });

  test("one rating per person per answer, and another person may rate it too", async () => {
    const session_id = crypto.randomUUID();
    await insertFeedback({ session_id, message_index: 3 });
    expect(
      await sqlstate(() => insertFeedback({ session_id, message_index: 3 })),
    ).toBe("23505");
    expect(
      await sqlstate(() =>
        insertFeedback({ session_id, message_index: 3, created_by: OTHER }),
      ),
    ).toBe("none");
    expect(
      await sqlstate(() => insertFeedback({ session_id, message_index: 5 })),
    ).toBe("none");
  });

  test("changing one's mind is an update of the same row", async () => {
    const session_id = crypto.randomUUID();
    const [{ id }] = await insertFeedback({ session_id, message_index: 7 });
    await q(
      `UPDATE whatsapp_agent_feedback
       SET rating = 'bad', expected_text = 'Otra cosa.' WHERE id = $1`,
      [id],
    );
    expect(
      await q(
        `SELECT rating, expected_text FROM whatsapp_agent_feedback WHERE id = $1`,
        [id],
      ),
    ).toEqual([{ rating: "bad", expected_text: "Otra cosa." }]);
  });

  test("rating, source and status are closed lists", async () => {
    expect(await sqlstate(() => insertFeedback({ rating: "meh" }))).toBe(
      "23514",
    );
    expect(await sqlstate(() => insertFeedback({ source: "web" }))).toBe(
      "23514",
    );
    expect(await sqlstate(() => insertFeedback({ source: "real" }))).toBe(
      "none",
    );
    expect(await sqlstate(() => insertFeedback({ status: "done" }))).toBe(
      "23514",
    );
    for (const status of ["open", "resolved", "dismissed"]) {
      expect(await sqlstate(() => insertFeedback({ status }))).toBe("none");
    }
  });

  test("the snapshot is a JSON object and a new rating is open", async () => {
    expect(
      await sqlstate(() => insertFeedback({ context: ["not", "an object"] })),
    ).toBe("23514");
    const [{ id }] = await insertFeedback();
    expect(
      await q(
        `SELECT status, source FROM whatsapp_agent_feedback WHERE id = $1`,
        [id],
      ),
    ).toEqual([{ status: "open", source: "playground" }]);
  });

  test("the session id is not a foreign key: the rating outlives its session", async () => {
    const [{ id: session_id }] = await insertSession();
    const [{ id }] = await insertFeedback({ session_id });
    await q(`DELETE FROM whatsapp_agent_playground_sessions WHERE id = $1`, [
      session_id,
    ]);
    expect(
      await q(`SELECT id FROM whatsapp_agent_feedback WHERE id = $1`, [id]),
    ).toHaveLength(1);
    // And it can name something that is not a playground session at all
    // (phase 2b: an inbox conversation).
    expect(
      await sqlstate(() =>
        insertFeedback({ session_id: crypto.randomUUID(), source: "real" }),
      ),
    ).toBe("none");
  });
});
