import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import { readOnlyGuard } from "./db";
import {
  IdIgnoredError,
  adminUserBody,
  applySql,
  collectUserRefs,
  importViaApi,
  normaliseUsers,
  planImport,
  sqlLiteral,
  sqlScript,
  userSql,
  type FetchLike,
  type SourceUser,
} from "./import-users-lib";
import { newPglite, pgliteDb } from "./test-helpers";

const HASH_A = `$2a$10$${"a".repeat(53)}`;
const HASH_B = `$2b$10$${"B".repeat(53)}`;
const ID = (n: number) => `0000000${n}-0000-4000-8000-00000000000${n}`;

const raw = [
  {
    u: {
      id: ID(1),
      email: "Ana@Example.test",
      password: HASH_A,
      email_verified: true,
      profile: { name: "Ana" },
      created_at: "2026-01-02T03:04:05Z",
      is_anonymous: false,
    },
  },
  {
    u: {
      id: ID(2),
      email: "bea@example.test",
      encrypted_password: HASH_B,
      email_confirmed_at: null,
      metadata: '{"name":"Bea"}',
      created_at: "2026-02-02T00:00:00Z",
    },
  },
  {
    u: {
      id: ID(3),
      email: null,
      password: null,
      is_anonymous: true,
      created_at: "2026-03-03T00:00:00Z",
    },
  },
];

describe("normaliseUsers", () => {
  test("reads the CLI shapes and tolerates column names", () => {
    const { users, problems } = normaliseUsers({ rows: raw });
    expect(problems).toEqual([]);
    expect(
      users.map((u) => [u.id, u.email, u.emailVerified, u.isAnonymous]),
    ).toEqual([
      [ID(1), "Ana@Example.test", true, false],
      [ID(2), "bea@example.test", false, false],
      [ID(3), null, false, true],
    ]);
    expect(users[0].passwordHash).toBe(HASH_A);
    expect(users[1].passwordHash).toBe(HASH_B);
    expect(users[1].metadata).toEqual({ name: "Bea" });
    expect(users[0].metadata).toEqual({ name: "Ana" });
  });

  test("a flat array and a row with a bad id", () => {
    const r = normaliseUsers([
      { id: "nope", email: "x@y.test" },
      { id: ID(1).toUpperCase(), email: "x@y.test" },
    ]);
    expect(r.users.length).toBe(1);
    expect(r.users[0].id).toBe(ID(1));
    expect(r.problems.join()).toContain("row 1: id is not a uuid");
    expect(normaliseUsers({ rows: [] }).problems[0]).toContain("no rows");
  });
});

describe("planImport", () => {
  const { users } = normaliseUsers({ rows: raw });

  test("the anonymous user is skipped when nothing references it, and needs sql when something does", () => {
    const skipped = planImport(users, []);
    expect(skipped.skipped.map((s) => s.user.id)).toEqual([ID(3)]);
    expect(skipped.create.map((e) => e.user.id)).toEqual([ID(1), ID(2)]);

    const used = planImport(users, [
      {
        user_id: ID(3),
        table: "bookings",
        column: "created_by_user_id",
        rows: 4,
        fk: true,
      },
      { user_id: ID(3), table: "x", column: "y", rows: 0, fk: true },
    ]);
    const anon = used.create.find((e) => e.user.id === ID(3));
    expect(anon?.via).toBe("sql");
    expect(anon?.refs.length).toBe(1);
    expect(used.warnings.join()).toContain("--mode sql");
    expect(used.skipped).toEqual([]);
  });

  test("warns for uppercase and unverified addresses; the plan has no problem", () => {
    const plan = planImport(users, []);
    expect(plan.problems).toEqual([]);
    expect(plan.warnings.join("\n")).toContain("uppercase");
    expect(plan.warnings.join("\n")).toContain("not verified");
  });

  test("a hash that is not bcrypt, a collision once lowercased and a duplicate id are problems", () => {
    const bad: SourceUser[] = [
      {
        id: ID(1),
        email: "a@x.test",
        passwordHash: "plain",
        emailVerified: true,
        metadata: {},
        createdAt: null,
        isAnonymous: false,
      },
      {
        id: ID(2),
        email: "A@x.test",
        passwordHash: HASH_A,
        emailVerified: true,
        metadata: {},
        createdAt: null,
        isAnonymous: false,
      },
      {
        id: ID(3),
        email: "a@X.test",
        passwordHash: HASH_A,
        emailVerified: true,
        metadata: {},
        createdAt: null,
        isAnonymous: false,
      },
      {
        id: ID(3),
        email: "c@x.test",
        passwordHash: HASH_A,
        emailVerified: true,
        metadata: {},
        createdAt: null,
        isAnonymous: false,
      },
    ];
    const plan = planImport(bad, []);
    const text = plan.problems.join("\n");
    expect(text).toContain("not a bcrypt hash");
    expect(text).toContain("collides");
    expect(text).toContain("appears twice");
  });
});

describe("importViaApi against a fake GoTrue", () => {
  const { users } = normaliseUsers({ rows: raw });
  const entries = planImport(users, []).create;

  function fakeGoTrue(opts: { ignoreId?: boolean; failFor?: string } = {}) {
    const db = new Map<string, Record<string, unknown>>();
    const calls: {
      method: string;
      url: string;
      body?: Record<string, unknown>;
      headers?: Record<string, string>;
    }[] = [];
    const fetchImpl: FetchLike = async (url, init) => {
      const method = init?.method ?? "GET";
      const body = init?.body
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : undefined;
      calls.push({ method, url, body, headers: init?.headers });
      const id = url.split("/admin/users/")[1];
      if (method === "GET") {
        const u = db.get(id);
        return {
          status: u ? 200 : 404,
          ok: !!u,
          text: async () => JSON.stringify(u ?? {}),
        };
      }
      if (body?.email === opts.failFor) {
        return {
          status: 422,
          ok: false,
          text: async () => '{"msg":"email exists"}',
        };
      }
      const created = {
        id: opts.ignoreId ? "99999999-9999-4999-8999-999999999999" : body?.id,
        email: String(body?.email).toLowerCase(),
        email_confirmed_at: body?.email_confirm ? "2026-12-02T00:00:00Z" : null,
      };
      db.set(String(created.id), created);
      return {
        status: 200,
        ok: true,
        text: async () => JSON.stringify(created),
      };
    };
    return { fetchImpl, calls, db };
  }

  test("the profile and the metadata columns are merged, not picked: an empty metadata must not hide the profile's name (the app of main reads profile.name)", () => {
    const { users } = normaliseUsers({
      rows: [
        {
          id: "00000000-0000-4000-8000-0000000000a1",
          email: "a@example.test",
          password: "$2a$10$" + "a".repeat(53),
          profile: { name: "Ana", avatar_url: "x" },
          metadata: {},
        },
        {
          id: "00000000-0000-4000-8000-0000000000a2",
          email: "b@example.test",
          profile: '{"name":"Bea","locale":"es"}',
          metadata: { locale: "en", plan: "x" },
        },
        {
          id: "00000000-0000-4000-8000-0000000000a3",
          email: "c@example.test",
          profile: "not json",
          metadata: ["not", "an", "object"],
        },
      ],
    });
    expect(users[0].metadata).toEqual({ name: "Ana", avatar_url: "x" });
    // on a clash the later column (metadata) wins, the rest is kept
    expect(users[1].metadata).toEqual({ name: "Bea", locale: "en", plan: "x" });
    expect(users[2].metadata).toEqual({});
  });

  test("sends id, hash, email_confirm and metadata with the service key, and creates the two", async () => {
    const fake = fakeGoTrue();
    const result = await importViaApi(
      fake.fetchImpl,
      "https://api.example.test/",
      "KEY",
      entries,
    );
    expect(result.created).toEqual([ID(1), ID(2)]);
    const post = fake.calls.find((c) => c.method === "POST");
    expect(post?.url).toBe("https://api.example.test/auth/v1/admin/users");
    expect(post?.body).toEqual({
      id: ID(1),
      email: "Ana@Example.test",
      email_confirm: true,
      user_metadata: { name: "Ana" },
      password_hash: HASH_A,
    });
    expect(post?.headers?.Authorization).toBe("Bearer KEY");
    expect(post?.headers?.apikey).toBe("KEY");
  });

  test("a second run creates nothing and reports the users as already there", async () => {
    const fake = fakeGoTrue();
    await importViaApi(
      fake.fetchImpl,
      "https://api.example.test",
      "KEY",
      entries,
    );
    const again = await importViaApi(
      fake.fetchImpl,
      "https://api.example.test",
      "KEY",
      entries,
    );
    expect(again.created).toEqual([]);
    expect(again.existing).toEqual([ID(1), ID(2)]);
  });

  test("a GoTrue that ignores the id stops the run at once, pointing at --mode sql", async () => {
    const fake = fakeGoTrue({ ignoreId: true });
    await expect(
      importViaApi(fake.fetchImpl, "https://api.example.test", "KEY", entries),
    ).rejects.toThrow(IdIgnoredError);
    expect(fake.calls.filter((c) => c.method === "POST").length).toBe(1);
  });

  test("a refused user is recorded and the others still go", async () => {
    const fake = fakeGoTrue({ failFor: "Ana@Example.test" });
    const result = await importViaApi(
      fake.fetchImpl,
      "https://api.example.test",
      "KEY",
      entries,
    );
    expect(result.failed.map((f) => f.id)).toEqual([ID(1)]);
    expect(result.created).toEqual([ID(2)]);
  });

  test("a user with no password sends no hash at all", () => {
    expect(
      adminUserBody({ ...users[0], passwordHash: null }),
    ).not.toHaveProperty("password_hash");
  });
});

describe("the SQL fallback, on PGlite with stand-ins for GoTrue's tables", () => {
  let pg: PGlite;
  beforeAll(async () => {
    pg = newPglite();
    // columns as remembered from GoTrue; NOT the real tables
    await pg.exec(`
      CREATE ROLE supabase_admin; -- the target guard of applySql looks for it
      CREATE SCHEMA auth;
      CREATE TABLE auth.users (
        instance_id uuid, id uuid PRIMARY KEY, aud text, role text, email text,
        encrypted_password text, email_confirmed_at timestamptz, raw_app_meta_data jsonb,
        raw_user_meta_data jsonb, created_at timestamptz, updated_at timestamptz,
        confirmation_token text NOT NULL, recovery_token text NOT NULL,
        email_change_token_new text NOT NULL, email_change text NOT NULL,
        is_anonymous boolean NOT NULL DEFAULT false);
      CREATE UNIQUE INDEX users_email_key ON auth.users (lower(email));
      CREATE TABLE auth.identities (
        id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
        provider_id text NOT NULL, provider text NOT NULL, identity_data jsonb NOT NULL,
        last_sign_in_at timestamptz, created_at timestamptz, updated_at timestamptz,
        UNIQUE (provider_id, provider));
    `);
  });
  afterAll(async () => {
    await pg.close();
  });

  const { users } = normaliseUsers({
    rows: [
      ...raw,
      {
        u: {
          id: ID(4),
          email: "o'brien@example.test",
          password: HASH_A,
          profile: { name: "O'Brien; DROP TABLE auth.users" },
          created_at: "2025-05-05T05:05:05Z",
        },
      },
    ],
  });
  const entries = planImport(users, [
    {
      user_id: ID(3),
      table: "bookings",
      column: "created_by",
      rows: 1,
      fk: true,
    },
  ]).create;

  test("every statement of the script runs, keeps the id, the hash and the date, and is safe to repeat", async () => {
    expect(entries.length).toBe(4);
    for (let run = 0; run < 2; run++) {
      await applySql(pgliteDb(pg), entries);
    }
    const u = (
      await pg.query<Record<string, unknown>>(
        "SELECT id, email, encrypted_password, email_confirmed_at IS NOT NULL AS confirmed, raw_user_meta_data, is_anonymous, created_at::text AS created FROM auth.users ORDER BY id",
      )
    ).rows;
    expect(u.length).toBe(4);
    expect(u[0]).toMatchObject({
      id: ID(1),
      email: "ana@example.test",
      encrypted_password: HASH_A,
      confirmed: true,
      is_anonymous: false,
    });
    expect(u[0].created).toContain("2026-01-02");
    expect(u[2]).toMatchObject({
      id: ID(3),
      email: null,
      is_anonymous: true,
      confirmed: false,
    });
    expect(u[3].raw_user_meta_data).toEqual({
      name: "O'Brien; DROP TABLE auth.users",
    });
    expect(u[3].email).toBe("o'brien@example.test");
  });

  test("an email identity exists for each user with an address, none for the anonymous one", async () => {
    const ids = (
      await pg.query<{
        user_id: string;
        provider_id: string;
        sub: string;
        verified: boolean;
      }>(
        `SELECT user_id, provider_id, identity_data->>'sub' AS sub, (identity_data->>'email_verified')::boolean AS verified
         FROM auth.identities WHERE provider = 'email' ORDER BY user_id`,
      )
    ).rows;
    expect(ids.map((i) => i.user_id)).toEqual([ID(1), ID(2), ID(4)]);
    expect(
      ids.every(
        (i) => i.provider_id === i.user_id && i.sub === i.user_id && i.verified,
      ),
    ).toBe(true);
  });

  test("literals are escaped and a NUL byte is refused", () => {
    expect(sqlLiteral("a'b")).toBe("'a''b'");
    expect(sqlLiteral(null)).toBe("NULL");
    expect(() => sqlLiteral("a\0b")).toThrow();
    expect(userSql(users[0]).length).toBe(2);
    expect(userSql(users[2]).length).toBe(1);
    expect(sqlScript(entries)).toMatch(
      /^-- generated.*\nBEGIN;\n[\s\S]*COMMIT;\n$/,
    );
  });
});

describe("applySql refuses a connection that is not the Supabase target", () => {
  test("an Insforge-like database (project_admin present, no supabase_admin) is not written to", async () => {
    const pg = newPglite();
    await pg.exec(`
      CREATE ROLE project_admin;
      CREATE SCHEMA auth;
      CREATE TABLE auth.users (id uuid PRIMARY KEY, email text);
      CREATE TABLE auth.identities (id uuid PRIMARY KEY);
    `);
    const users = normaliseUsers([
      {
        id: ID(1),
        email: "ana@example.test",
        encrypted_password:
          "$2a$10$abcdefghijklmnopqrstuuabcdefghijklmnopqrstuvwxyz01234",
        email_confirmed_at: "2026-01-02T00:00:00Z",
      },
    ]).users;
    const entries = planImport(users, []).create;
    await expect(applySql(pgliteDb(pg), entries)).rejects.toThrow(
      /does not look like the Supabase target/,
    );
    expect(
      (await pg.query("SELECT count(*)::int AS n FROM auth.users")).rows,
    ).toEqual([{ n: 0 }]);
    // and a database with neither role is refused as well
    const bare = newPglite();
    await bare.exec(
      "CREATE SCHEMA auth; CREATE TABLE auth.users (id uuid PRIMARY KEY)",
    );
    await expect(applySql(pgliteDb(bare), entries)).rejects.toThrow(
      /does not look like the Supabase target/,
    );
    await pg.close();
    await bare.close();
  });
});

describe("collectUserRefs", () => {
  test("finds foreign keys and plain uuid columns, counts rows per user, and writes nothing", async () => {
    const pg = newPglite();
    await pg.exec(`
      CREATE SCHEMA auth; CREATE TABLE auth.users (id uuid PRIMARY KEY);
      INSERT INTO auth.users VALUES ('${ID(1)}'), ('${ID(3)}');
      CREATE TABLE public.bookings (id uuid PRIMARY KEY, created_by_user_id uuid REFERENCES auth.users(id), staff_id uuid);
      CREATE TABLE public.notes (id uuid PRIMARY KEY, author uuid);
      INSERT INTO public.bookings VALUES
        ('${ID(1)}', '${ID(3)}', NULL), ('${ID(2)}', '${ID(3)}', '${ID(1)}'), ('${ID(4)}', NULL, NULL);
      INSERT INTO public.notes VALUES ('${ID(1)}', '${ID(1)}'), ('${ID(2)}', '99999999-9999-4999-8999-999999999999');
    `);
    const refs = await pgliteDb(pg).readOnly((tx) =>
      collectUserRefs(readOnlyGuard(tx)),
    );
    const keyed = Object.fromEntries(
      refs.map((r) => [
        `${r.table}.${r.column}.${r.user_id.slice(-1)}`,
        [r.rows, r.fk],
      ]),
    );
    expect(keyed).toEqual({
      "bookings.created_by_user_id.3": [2, true],
      "bookings.id.1": [1, false],
      "bookings.staff_id.1": [1, false],
      "notes.author.1": [1, false],
      "notes.id.1": [1, false],
    });
    await pg.close();
  });
});
