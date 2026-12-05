import { describe, expect, test } from "bun:test";
import { redactUrl, scrubSecrets } from "./db";
import {
  assertSafeTarget,
  blockers,
  describeFailure,
  describeIdentity,
  sqlState,
  statementKind,
  TARGET_OWNER_ROLE,
  type Preflight,
  type RestoreOptions,
} from "./restore-lib";

const clean: Preflight = {
  nonEmpty: [],
  openDefaults: [],
  openSchemaCreate: [],
  canCreateInPublic: true,
  missingRoles: [],
  authUsers: 12,
  hasBtreeGist: true,
  hasPgcrypto: true,
  identity: {
    database: "rehearsal",
    serverVersion: "17.6",
    currentUser: "postgres",
    bookings: 0,
    contacts: 0,
    looksLikeInsforge: false,
  },
};
const opts: RestoreOptions = {
  wipe: false,
  confirm: null,
  allowEmptyUsers: false,
  allowDataLoss: false,
};

describe("assertSafeTarget", () => {
  test("refuses anything that looks like Insforge, in any case", () => {
    for (const url of [
      "postgres://u:p@db.insforge.app:5432/postgres",
      "postgres://u:p@HOST.INSFORGE.APP/postgres",
      "postgres://u:p@10.0.0.1/insforge_db",
    ]) {
      expect(() => assertSafeTarget(url)).toThrow(/looks like Insforge/);
    }
  });

  test("the refusal never prints the password", () => {
    try {
      assertSafeTarget("postgres://u:s3cr3t@db.insforge.app/postgres");
    } catch (error) {
      expect((error as Error).message).not.toContain("s3cr3t");
    }
  });

  test("refuses the source itself, even spelled differently", () => {
    expect(() =>
      assertSafeTarget(
        "postgres://a:b@Db.Example.test/postgres",
        "postgres://x:y@db.example.test:5432/postgres?sslmode=require",
      ),
    ).toThrow(/same database as the source/);
  });

  test("accepts a distinct postgres URL and answers its host", () => {
    expect(
      assertSafeTarget(
        "postgresql://u:p@127.0.0.1:5433/postgres",
        "postgres://u:p@src.test/postgres",
      ),
    ).toEqual({ host: "127.0.0.1", database: "postgres" });
  });

  test("refuses other protocols and junk", () => {
    expect(() => assertSafeTarget("https://db.example.test")).toThrow(
      /postgres/,
    );
    expect(() => assertSafeTarget("not a url")).toThrow(/not a URL/);
  });
});

describe("blockers", () => {
  test("a clean, empty target with users has no blocker", () => {
    expect(blockers(clean, opts)).toEqual([]);
  });

  test("a non-empty target is refused unless --wipe AND the server's database name is typed", () => {
    const full = { ...clean, nonEmpty: [{ kind: "table", name: "bookings" }] };
    expect(blockers(full, opts).join(" ")).toContain("not empty");
    expect(blockers(full, { ...opts, wipe: true }).join(" ")).toContain(
      "--confirm rehearsal",
    );
    expect(
      blockers(full, { ...opts, wipe: true, confirm: "wrong" }).join(" "),
    ).toContain("--confirm");
    expect(
      blockers(full, { ...opts, wipe: true, confirm: "rehearsal" }),
    ).toEqual([]);
  });

  test("the host name is NOT a confirmation: through the tunnel it is always 127.0.0.1", () => {
    const full = { ...clean, nonEmpty: [{ kind: "table", name: "bookings" }] };
    for (const host of ["127.0.0.1", "localhost", "db.example.test"]) {
      expect(
        blockers(full, { ...opts, wipe: true, confirm: host }).join(" "),
      ).toContain("--confirm rehearsal");
    }
  });

  test("--wipe on an empty target still needs the confirmation word", () => {
    expect(blockers(clean, { ...opts, wipe: true }).join(" ")).toContain(
      "--confirm",
    );
  });

  test("a target holding bookings or contacts is not wiped without the second flag, even with the right word", () => {
    for (const held of [
      { bookings: 3, contacts: 0 },
      { bookings: 0, contacts: 1 },
    ]) {
      const live = {
        ...clean,
        nonEmpty: [{ kind: "table", name: "bookings" }],
        identity: { ...clean.identity, ...held },
      };
      const wipe = { ...opts, wipe: true, confirm: "rehearsal" };
      const msg = blockers(live, wipe).join(" ");
      expect(msg).toContain("--allow-data-loss");
      expect(msg).toContain("holds data");
      expect(msg).toContain("PostgreSQL 17.6");
      expect(blockers(live, { ...wipe, allowDataLoss: true })).toEqual([]);
      // and the flag alone does not replace the typed name
      expect(
        blockers(live, { ...opts, wipe: true, allowDataLoss: true }).join(" "),
      ).toContain("--confirm rehearsal");
    }
  });

  test("a connection that looks like Insforge blocks", () => {
    expect(
      blockers(
        {
          ...clean,
          identity: { ...clean.identity, looksLikeInsforge: true },
        },
        opts,
      ).join(" "),
    ).toContain("does not look like the Supabase target");
  });

  test("a connection that is not postgres blocks: the restored objects would belong to it (a real run as supabase_admin did exactly that)", () => {
    for (const who of ["supabase_admin", "supabase_storage_admin", "someone"]) {
      const stop = blockers(
        { ...clean, identity: { ...clean.identity, currentUser: who } },
        opts,
      ).join(" ");
      expect(stop).toContain(`connected as ${who}`);
      expect(stop).toContain("Connect as postgres");
      expect(stop).toContain("prepare-target.sql needs supabase_admin");
    }
    expect(blockers(clean, opts)).toEqual([]);
    expect(TARGET_OWNER_ROLE).toBe("postgres");
  });

  test("describeIdentity says what the server reported, with the counts", () => {
    expect(describeIdentity(clean.identity)).toBe(
      'target identity: database "rehearsal", PostgreSQL 17.6, connected as postgres, bookings 0 rows, contacts 0 rows',
    );
    expect(
      describeIdentity({ ...clean.identity, bookings: null, contacts: null }),
    ).toContain("bookings no table, contacts no table");
  });

  test("schema public open to CREATE blocks", () => {
    expect(
      blockers({ ...clean, openSchemaCreate: ["PUBLIC"] }, opts).join(" "),
    ).toContain("PUBLIC create objects");
  });

  test("a role that cannot create in public blocks BEFORE the restore dies at its first CREATE", () => {
    // The VPS's `essentia` (2026-12-05): the schema belongs to the database's owner and
    // postgres has only USAGE, so the restore failed at statement 11 of 415 (42501).
    const told = blockers({ ...clean, canCreateInPublic: false }, opts).join(
      " ",
    );
    expect(told).toContain("postgres cannot create objects in schema public");
    expect(told).toContain("prepare-target.sql");
    expect(blockers(clean, opts)).toEqual([]);
  });

  test("open defaults, missing roles, no users and no btree_gist each block", () => {
    expect(
      blockers(
        { ...clean, openDefaults: ["postgres (public) gives anon SELECT"] },
        opts,
      ).join(" "),
    ).toContain("still open");
    expect(
      blockers({ ...clean, missingRoles: ["authenticator"] }, opts).join(" "),
    ).toContain("authenticator");
    expect(blockers({ ...clean, authUsers: 0 }, opts).join(" ")).toContain(
      "import-users",
    );
    expect(
      blockers({ ...clean, authUsers: 0 }, { ...opts, allowEmptyUsers: true }),
    ).toEqual([]);
    expect(blockers({ ...clean, authUsers: null }, opts).join(" ")).toContain(
      "not a Supabase",
    );
    expect(
      blockers({ ...clean, hasBtreeGist: false }, opts).join(" "),
    ).toContain("btree_gist");
  });
});

describe("a failed statement is described without its text", () => {
  const insert = `INSERT INTO public.service_configs (id, google_access_token) VALUES ('11111111-1111-4111-8111-111111111111', 'ya29.SECRET-TOKEN-VALUE')`;

  test("statementKind reads the first words, skipping modifiers", () => {
    expect(statementKind(insert)).toBe("INSERT");
    expect(statementKind("COPY public.t (a) FROM stdin;")).toBe("COPY");
    expect(statementKind("CREATE OR REPLACE FUNCTION public.f() ...")).toBe(
      "CREATE FUNCTION",
    );
    expect(statementKind("CREATE UNIQUE INDEX i ON t (a)")).toBe(
      "CREATE INDEX",
    );
    expect(statementKind("ALTER TABLE ONLY public.t ADD CONSTRAINT c")).toBe(
      "ALTER TABLE",
    );
    expect(statementKind("GRANT SELECT ON t TO anon")).toBe("GRANT");
    expect(statementKind("")).toBe("UNKNOWN");
  });

  test("an INSERT failure names the kind, the table, the SQLSTATE and the message, never a value", () => {
    const error = Object.assign(
      new Error(
        'duplicate key value violates unique constraint "service_configs_pkey"',
      ),
      { code: "23505" },
    );
    const line = describeFailure(insert, 7, 40, error);
    expect(line).toBe(
      'statement 7 of 40 failed (INSERT public.service_configs; SQLSTATE 23505): duplicate key value violates unique constraint "service_configs_pkey"',
    );
    expect(line).not.toContain("ya29");
    expect(line).not.toContain("11111111");
    expect(line).not.toContain("google_access_token");
  });

  test("a class 22 or unknown-state message of a data statement is withheld (it quotes the value)", () => {
    const quoted = Object.assign(
      new Error(
        'invalid input syntax for type uuid: "ya29.SECRET-TOKEN-VALUE"',
      ),
      { code: "22P02" },
    );
    const a = describeFailure(insert, 1, 1, quoted);
    expect(a).toContain("SQLSTATE 22P02");
    expect(a).toContain("message withheld");
    expect(a).not.toContain("ya29");
    // a driver error that carries no SQLSTATE at all is withheld as well
    const b = describeFailure(
      insert,
      1,
      1,
      new Error('syntax error at or near "ya29.SECRET"'),
    );
    expect(b).toContain("SQLSTATE unknown");
    expect(b).not.toContain("ya29");
  });

  test("DDL keeps its message, and the text of the statement is never printed", () => {
    const error = Object.assign(new Error('relation "half" already exists'), {
      code: "42P07",
    });
    const line = describeFailure(
      "CREATE TABLE public.half (secret_default text DEFAULT 'x');",
      2,
      2,
      error,
    );
    expect(line).toBe(
      'statement 2 of 2 failed (CREATE TABLE; SQLSTATE 42P07): relation "half" already exists',
    );
  });

  test("sqlState takes PGlite's code and Bun.SQL's code or errno, and nothing else", () => {
    expect(sqlState({ code: "23505" })).toBe("23505");
    expect(sqlState({ errno: "42P01" })).toBe("42P01");
    expect(
      sqlState({ code: "ERR_POSTGRES_SERVER_ERROR", errno: "23503" }),
    ).toBe("23503");
    expect(sqlState({ code: "ERR_POSTGRES_CONNECTION_CLOSED" })).toBeNull();
    expect(sqlState(new Error("x"))).toBeNull();
    expect(sqlState(null)).toBeNull();
  });
});

describe("secrets", () => {
  test("redactUrl hides the password only", () => {
    expect(redactUrl("postgres://u:s3cr3t@h:5432/db")).toBe(
      "postgres://u:***@h:5432/db",
    );
    expect(redactUrl("garbage")).toBe("<unparseable url>");
  });

  test("scrubSecrets removes the string and its password from a message", () => {
    const url = "postgres://u:s3cr3t@h/db";
    expect(
      scrubSecrets(`connect failed for ${url} (password s3cr3t)`, [url, ""]),
    ).toBe("connect failed for *** (password ***)");
  });
});
