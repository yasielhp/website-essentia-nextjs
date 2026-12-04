import { describe, expect, test } from "bun:test";
import { newPglite, pgliteDb } from "./test-helpers";
import {
  EXPECTED_STORAGE_POLICIES,
  FORMER_STORAGE_POLICIES,
  REWRITTEN_COLUMNS,
  contentHashSql,
  diffCatalogs,
  formatReport,
  type Catalog,
  type FunctionInfo,
  type PrivilegeRow,
  type StorageObjectsInfo,
} from "./parity-lib";

const SCHEMA_OK: PrivilegeRow[] = ["anon", "authenticated", "service_role"].map(
  (grantee) => ({
    object: "schema",
    name: "public",
    grantee,
    privilege: "USAGE",
    grantable: false,
  }),
);

/** What pg_policies prints for the three expressions of storage-policies.sql (see parity-lib.ts). */
const EVENTS_READ = "(bucket_id = 'events'::text)";
const STAFF_WRITE =
  "((bucket_id = 'events'::text) AND (get_user_role(uid()) = ANY (ARRAY['admin'::text, 'staff'::text])))";

/** storage.objects as storage-policies.sql leaves it. */
const goodStorage = (): StorageObjectsInfo => ({
  rls: true,
  policies: Object.entries(EXPECTED_STORAGE_POLICIES).map(([name, w]) => {
    const clause = w.staffOnly ? STAFF_WRITE : EVENTS_READ;
    return {
      name,
      permissive: "PERMISSIVE",
      roles: w.roles,
      command: w.command,
      using: w.command === "INSERT" ? null : clause,
      withCheck:
        w.command === "INSERT" || w.command === "UPDATE" ? clause : null,
    };
  }),
});

const empty = (): Catalog => ({
  tables: [],
  columns: [],
  privileges: [
    ...["anon", "authenticated", "service_role"].map((grantee) => ({
      object: "schema",
      name: "public",
      grantee,
      privilege: "USAGE",
      grantable: false,
    })),
  ],
  columnPrivileges: [],
  functions: [],
  policies: [],
  constraints: [],
  indexes: [],
  triggers: [],
  sequences: [],
  enums: [],
  extensions: [],
  schemas: ["public"],
  defaultAcls: [],
  storageObjects: goodStorage(),
  browserRoles: [
    { name: "anon", dangerous: [], memberOf: [] },
    { name: "authenticated", dangerous: [], memberOf: [] },
  ],
  rowCounts: {},
  contentHashes: null,
});

const fn = (
  signature: string,
  over: Partial<FunctionInfo> = {},
): FunctionInfo => ({
  signature,
  md5: "m",
  securityDefiner: true,
  volatility: "v",
  config: null,
  language: "plpgsql",
  result: "void",
  owner: "project_admin",
  ...over,
});
const priv = (over: Partial<PrivilegeRow>): PrivilegeRow => ({
  object: "table",
  name: "t",
  grantee: "anon",
  privilege: "SELECT",
  grantable: false,
  ...over,
});

describe("diffCatalogs: allow-list is explicit and directional", () => {
  test("the three admin functions may be missing on the target, with the reason on record", () => {
    const s = empty();
    s.functions = [
      fn("admin_set_user_password(p_user_id uuid, p_new_password text)"),
      fn("admin_update_user_email(p_user_id uuid, p_new_email text)"),
      fn("admin_verify_email(p_email text)"),
    ];
    s.privileges = [
      ...SCHEMA_OK,
      priv({
        object: "function",
        name: "admin_verify_email(p_email text)",
        grantee: "project_admin",
        privilege: "EXECUTE",
      }),
    ];
    const r = diffCatalogs(s, empty());
    expect(r.ok).toBe(true);
    expect(r.allowed.filter((a) => a.category === "functions").length).toBe(3);
  });

  test("any other function missing on the target fails", () => {
    const s = empty();
    s.functions = [fn("reserve_coupon(p_booking uuid)")];
    expect(diffCatalogs(s, empty()).ok).toBe(false);
  });

  test("an admin function present on the target fails as critical", () => {
    const t = empty();
    t.functions = [
      fn("admin_verify_email(p_email text)", { owner: "postgres" }),
    ];
    const r = diffCatalogs(empty(), t);
    expect(
      r.differences.some(
        (d) => d.severity === "critical" && d.category === "functions",
      ),
    ).toBe(true);
  });

  test("owners map project_admin to the target's owner, and nothing else", () => {
    const s = empty();
    const t = empty();
    s.tables = [
      {
        name: "a",
        kind: "r",
        owner: "project_admin",
        rls: true,
        forceRls: false,
      },
    ];
    t.tables = [
      { name: "a", kind: "r", owner: "postgres", rls: true, forceRls: false },
    ];
    expect(diffCatalogs(s, t).ok).toBe(true);
    t.tables[0].owner = "supabase_admin";
    expect(diffCatalogs(s, t).ok).toBe(false);
    expect(diffCatalogs(s, t, { targetOwner: "supabase_admin" }).ok).toBe(true);
  });

  test("the source's service-key grants are compared with service_role's, role by role", () => {
    const s = empty();
    const t = empty();
    s.privileges = [
      ...SCHEMA_OK,
      priv({ grantee: "project_admin", privilege: "DELETE" }),
      priv({ grantee: "anon" }),
    ];
    t.privileges = [
      ...SCHEMA_OK,
      priv({ grantee: "service_role", privilege: "DELETE" }),
      priv({ grantee: "anon" }),
      priv({ grantee: "postgres", privilege: "DELETE" }),
    ];
    expect(diffCatalogs(s, t).ok).toBe(true);
    t.privileges = t.privileges.filter(
      (p) => p.object === "schema" || p.grantee !== "service_role",
    );
    const r = diffCatalogs(s, t);
    expect(r.differences[0].key).toBe("table t | <service key> | DELETE");
  });

  test("a grant the target has and the source has not is critical for the browser roles and PUBLIC only", () => {
    const t = empty();
    for (const grantee of ["anon", "authenticated", "PUBLIC"]) {
      t.privileges = [...SCHEMA_OK, priv({ grantee })];
      expect(diffCatalogs(empty(), t).differences[0].severity).toBe("critical");
    }
    t.privileges = [...SCHEMA_OK, priv({ grantee: "somebody" })];
    expect(diffCatalogs(empty(), t).differences[0].severity).toBe("error");
  });

  test("MAINTAIN for the service key on a PG17 target is allowed, visibly, when the source has none", () => {
    const t = empty();
    t.privileges = [
      ...SCHEMA_OK,
      priv({ grantee: "service_role", privilege: "MAINTAIN" }),
      priv({ name: "u", grantee: "service_role", privilege: "MAINTAIN" }),
    ];
    const r = diffCatalogs(empty(), t);
    expect(r.ok).toBe(true);
    const line = r.allowed.find((a) => a.key.startsWith("MAINTAIN for"));
    expect(line?.key).toBe("MAINTAIN for service_role on 2 object(s)");
    expect(line?.reason).toContain("never for anon, authenticated or PUBLIC");
  });

  test("MAINTAIN for anon, authenticated or PUBLIC on the target is critical, never ignored", () => {
    for (const grantee of ["anon", "authenticated", "PUBLIC"]) {
      const t = empty();
      t.privileges = [
        ...SCHEMA_OK,
        priv({ grantee, privilege: "MAINTAIN" }),
        // the allowance for the service key must not hide it
        priv({ grantee: "service_role", privilege: "MAINTAIN" }),
      ];
      const r = diffCatalogs(empty(), t);
      expect(r.ok, grantee).toBe(false);
      expect(r.differences.map((d) => [d.severity, d.key])).toEqual([
        ["critical", `table t | ${grantee} | MAINTAIN`],
      ]);
    }
  });

  test("MAINTAIN for another role, or for the service key on a function or a source that has it, is compared like any privilege", () => {
    const t = empty();
    t.privileges = [
      ...SCHEMA_OK,
      priv({ grantee: "somebody", privilege: "MAINTAIN" }),
    ];
    expect(diffCatalogs(empty(), t).differences[0].severity).toBe("error");
    // a source that HAS MAINTAIN (PG17 on both sides): the service key must match it
    const s = empty();
    s.privileges = [
      ...SCHEMA_OK,
      priv({ grantee: "project_admin", privilege: "MAINTAIN" }),
    ];
    const u = empty();
    expect(diffCatalogs(s, u).differences[0].message).toContain(
      "granted on the source, not granted on the target",
    );
    u.privileges = [
      ...SCHEMA_OK,
      priv({ grantee: "service_role", privilege: "MAINTAIN" }),
      priv({ name: "extra", grantee: "service_role", privilege: "MAINTAIN" }),
    ];
    // the second one has no counterpart and the source shows MAINTAIN, so it is not excused
    expect(diffCatalogs(s, u).differences.map((d) => d.key)).toEqual([
      "table extra | <service key> | MAINTAIN",
    ]);
  });

  test("storage.objects of the target: RLS off, a stray policy, a missing one and a wrongly bound one are critical or reported", () => {
    const ok = diffCatalogs(empty(), empty());
    expect(ok.ok).toBe(true);
    const noTable = empty();
    noTable.storageObjects = null;
    expect(diffCatalogs(empty(), noTable).differences[0]).toMatchObject({
      category: "storage.objects",
      severity: "critical",
    });
    const rlsOff = empty();
    rlsOff.storageObjects = { ...goodStorage(), rls: false };
    expect(diffCatalogs(empty(), rlsOff).differences[0].key).toBe(
      "storage.objects | row level security",
    );
    const stray = empty();
    stray.storageObjects = goodStorage();
    stray.storageObjects.policies.push({
      name: "allow_all_consents",
      permissive: "PERMISSIVE",
      roles: "{public}",
      command: "SELECT",
      using: "true",
      withCheck: null,
    });
    const r = diffCatalogs(empty(), stray);
    expect(r.differences.map((d) => [d.severity, d.key])).toEqual([
      ["critical", "policy allow_all_consents"],
    ]);
    const missing = empty();
    missing.storageObjects = goodStorage();
    missing.storageObjects.policies = missing.storageObjects.policies.filter(
      (p) => p.name !== "public_read_events",
    );
    expect(diffCatalogs(empty(), missing).differences[0].message).toContain(
      "missing on the target",
    );
    const widened = empty();
    widened.storageObjects = goodStorage();
    widened.storageObjects.policies = widened.storageObjects.policies.map(
      (p) => (p.name === "public_read_events" ? { ...p, using: "true" } : p),
    );
    expect(diffCatalogs(empty(), widened).differences[0]).toMatchObject({
      key: "policy public_read_events",
      severity: "critical",
    });
    const wrongRole = empty();
    wrongRole.storageObjects = goodStorage();
    wrongRole.storageObjects.policies = wrongRole.storageObjects.policies.map(
      (p) =>
        p.name === "admin_staff_upload_events"
          ? { ...p, roles: "{public}" }
          : p,
    );
    expect(diffCatalogs(empty(), wrongRole).ok).toBe(false);
    // the source's storage is Insforge's: never compared, only listed
    const src = empty();
    src.storageObjects = { rls: false, policies: [] };
    expect(diffCatalogs(src, empty()).ok).toBe(true);
  });

  test("storage.objects of the target: a write that lets a client in is critical, in every way it can be written; the printed form with schema prefixes is accepted", () => {
    const withPolicy = (
      name: string,
      change: (
        p: StorageObjectsInfo["policies"][number],
      ) => Partial<StorageObjectsInfo["policies"][number]>,
    ) => {
      const t = empty();
      t.storageObjects = goodStorage();
      t.storageObjects.policies = t.storageObjects.policies.map((p) =>
        p.name === name ? { ...p, ...change(p) } : p,
      );
      return diffCatalogs(empty(), t);
    };
    const unqualified = STAFF_WRITE.replace(
      "get_user_role(uid())",
      "public.get_user_role(auth.uid())",
    );
    expect(unqualified).not.toBe(STAFF_WRITE);
    // the other way pg_policies prints it (an empty search_path) is the same policy
    expect(
      withPolicy("admin_staff_delete_events", () => ({ using: unqualified }))
        .ok,
    ).toBe(true);
    const bad: [
      string,
      string,
      Partial<StorageObjectsInfo["policies"][number]>,
    ][] = [
      [
        "the old open insert",
        "admin_staff_upload_events",
        { withCheck: EVENTS_READ },
      ],
      [
        "the old open delete",
        "admin_staff_delete_events",
        { using: EVENTS_READ },
      ],
      [
        "an update open in its check",
        "admin_staff_update_events",
        { withCheck: EVENTS_READ },
      ],
      [
        "an update open in its using",
        "admin_staff_update_events",
        { using: EVENTS_READ },
      ],
      [
        "a partner let in",
        "admin_staff_delete_events",
        {
          using: STAFF_WRITE.replace(
            "'staff'::text]",
            "'staff'::text, 'partner'::text]",
          ),
        },
      ],
      [
        "only staff let in",
        "admin_staff_delete_events",
        { using: STAFF_WRITE.replace("'admin'::text, ", "") },
      ],
      [
        "an OR instead of the AND",
        "admin_staff_upload_events",
        { withCheck: STAFF_WRITE.replace(") AND (", ") OR (") },
      ],
      [
        "the role test alone",
        "admin_staff_upload_events",
        {
          withCheck:
            "(get_user_role(uid()) = ANY (ARRAY['admin'::text, 'staff'::text]))",
        },
      ],
      [
        "an expression that merely mentions both",
        "admin_staff_upload_events",
        { withCheck: `(${STAFF_WRITE} OR true)` },
      ],
      ["no expression at all", "admin_staff_delete_events", { using: null }],
      [
        "a restrictive policy",
        "admin_staff_delete_events",
        { permissive: "RESTRICTIVE" },
      ],
      [
        "a read that is no longer bounded to events",
        "public_read_events",
        { using: `${EVENTS_READ} OR true` },
      ],
    ];
    for (const [label, name, change] of bad) {
      const r = withPolicy(name, () => change);
      expect(
        r.differences.map((d) => [d.severity, d.key]),
        label,
      ).toEqual([["critical", `policy ${name}`]]);
    }
    // the three former names are said for what they are
    for (const former of FORMER_STORAGE_POLICIES) {
      const t = empty();
      t.storageObjects = goodStorage();
      t.storageObjects.policies.push({
        name: former,
        permissive: "PERMISSIVE",
        roles: "{authenticated}",
        command: "INSERT",
        using: null,
        withCheck: "(bucket_id = 'events'::text)",
      });
      const r = diffCatalogs(empty(), t);
      expect(r.differences.map((d) => [d.severity, d.key])).toEqual([
        ["critical", `policy ${former}`],
      ]);
      expect(r.differences[0].message).toContain("ANY signed-in account");
    }
  });

  test("the intended difference from Insforge's storage policies is listed with its reason and excuses nothing else", () => {
    // the source has Insforge's open writes: nothing is compared, so nothing differs, and the note says why
    const src = empty();
    src.storageObjects = {
      rls: true,
      policies: [
        {
          name: "authenticated_upload_events",
          permissive: "PERMISSIVE",
          roles: "{authenticated}",
          command: "INSERT",
          using: null,
          withCheck: "(bucket_id = 'events'::text)",
        },
      ],
    };
    const ok = diffCatalogs(src, empty());
    expect(ok.ok).toBe(true);
    const note = ok.allowed.find(
      (a) => a.key === "write policies narrower than the source's",
    );
    expect(note?.category).toBe("storage.objects");
    expect(note?.reason).toContain("admin or staff");
    expect(note?.reason).toContain("2026-12-04");
    // the same source, but the TARGET carries the source's open write: still critical
    const open = empty();
    open.storageObjects = goodStorage();
    open.storageObjects.policies = open.storageObjects.policies
      .filter((p) => p.name !== "admin_staff_upload_events")
      .concat(src.storageObjects.policies);
    const r = diffCatalogs(src, open);
    expect(r.ok).toBe(false);
    expect(r.differences.map((d) => [d.severity, d.category, d.key])).toEqual([
      ["critical", "storage.objects", "policy authenticated_upload_events"],
      ["error", "storage.objects", "policy admin_staff_upload_events"],
    ]);
    // the note is information, never a difference
    expect(
      ok.differences.some(
        (d) => d.key === "write policies narrower than the source's",
      ),
    ).toBe(false);
  });

  test("a grant option that differs is reported", () => {
    const s = empty();
    const t = empty();
    s.privileges = [...SCHEMA_OK, priv({ grantable: true })];
    t.privileges = [...SCHEMA_OK, priv({ grantable: false })];
    expect(diffCatalogs(s, t).differences[0].message).toContain("grant option");
  });

  test("source schemas other than public must be known or acknowledged", () => {
    const s = empty();
    s.schemas = ["public", "billing_old"];
    const r = diffCatalogs(s, empty());
    expect(r.ok).toBe(false);
    expect(r.differences[0].message).toContain(
      "--ack-source-schema billing_old",
    );
    expect(
      diffCatalogs(s, empty(), { acknowledgedSourceSchemas: ["billing_old"] })
        .ok,
    ).toBe(true);
    s.schemas = ["public", "auth", "system", "payments"];
    expect(diffCatalogs(s, empty()).ok).toBe(true);
  });

  test("schema public must exist on both sides", () => {
    const t = empty();
    t.schemas = [];
    expect(diffCatalogs(empty(), t).ok).toBe(false);
  });

  test("the target's extra extensions are allowed, the source's others are not", () => {
    const s = empty();
    const t = empty();
    t.extensions = [{ name: "pg_graphql", version: "1", schema: "graphql" }];
    expect(diffCatalogs(s, t).ok).toBe(true);
    t.extensions = [
      { name: "something_new", version: "1", schema: "extensions" },
    ];
    expect(diffCatalogs(s, t).ok).toBe(false);
    s.extensions = [{ name: "btree_gist", version: "1.7", schema: "public" }];
    t.extensions = [];
    expect(diffCatalogs(s, t).ok).toBe(false);
    t.extensions = [
      { name: "btree_gist", version: "1.8", schema: "extensions" },
    ];
    const ok = diffCatalogs(s, t);
    expect(ok.ok).toBe(true);
    expect(
      ok.allowed.some((a) =>
        a.key.startsWith("btree_gist 1.7@public -> 1.8@extensions"),
      ),
    ).toBe(true);
  });

  test("an open default privilege on the target alone is asserted, whatever the source says", () => {
    const t = empty();
    t.defaultAcls = [
      {
        owner: "supabase_admin",
        scope: "global",
        objtype: "f",
        grantee: "anon",
        privilege: "EXECUTE",
      },
    ];
    const r = diffCatalogs(empty(), t);
    expect(r.differences[0].category).toBe("target default privileges");
    // the source's own (open) defaults are never a difference
    const s = empty();
    s.defaultAcls = [
      {
        owner: "project_admin",
        scope: "public",
        objtype: "r",
        grantee: "anon",
        privilege: "SELECT",
      },
    ];
    expect(diffCatalogs(s, empty()).ok).toBe(true);
  });

  test("anon or authenticated with BYPASSRLS, any role attribute or a membership is critical, on the target alone (a rehearsal found it undetected)", () => {
    const t = empty();
    t.browserRoles = [
      { name: "anon", dangerous: ["BYPASSRLS"], memberOf: [] },
      { name: "authenticated", dangerous: [], memberOf: ["service_role"] },
    ];
    const r = diffCatalogs(empty(), t);
    expect(r.differences.map((d) => [d.category, d.key, d.severity])).toEqual([
      ["target browser roles", "role anon", "critical"],
      ["target browser roles", "role authenticated | membership", "critical"],
    ]);
    expect(r.differences[0].message).toContain("BYPASSRLS");
    expect(r.differences[1].message).toContain("service_role");
    // the source's roles are never compared: Insforge's own may be anything
    const s = empty();
    s.browserRoles = [{ name: "anon", dangerous: ["LOGIN"], memberOf: ["x"] }];
    expect(diffCatalogs(s, empty()).ok).toBe(true);
  });

  test("a default privilege for PUBLIC is as open as one for anon", () => {
    const t = empty();
    t.defaultAcls = [
      {
        owner: "postgres",
        scope: "global (built-in default, no entry)",
        objtype: "f",
        grantee: "PUBLIC",
        privilege: "EXECUTE",
      },
    ];
    const r = diffCatalogs(empty(), t);
    expect(r.differences[0]).toMatchObject({
      category: "target default privileges",
      severity: "critical",
    });
  });

  test("the schema's ACL is asserted on the target alone, whatever the source's is", () => {
    const s = empty();
    s.privileges.push({
      object: "schema",
      name: "public",
      grantee: "project_admin",
      privilege: "CREATE",
      grantable: false,
    });
    s.privileges.push({
      object: "schema",
      name: "public",
      grantee: "PUBLIC",
      privilege: "USAGE",
      grantable: false,
    });
    expect(diffCatalogs(s, empty()).ok).toBe(true);
    expect(
      diffCatalogs(s, empty()).allowed.some((a) =>
        a.key.startsWith("source ACL of public"),
      ),
    ).toBe(true);
    const t = empty();
    t.privileges.push({
      object: "schema",
      name: "public",
      grantee: "anon",
      privilege: "CREATE",
      grantable: false,
    });
    const r = diffCatalogs(empty(), t);
    expect(r.differences.map((d) => [d.category, d.severity, d.key])).toEqual([
      ["schema privileges", "critical", "schema public | anon | CREATE"],
    ]);
    const u = empty();
    u.privileges = u.privileges.filter((p) => p.grantee !== "authenticated");
    expect(diffCatalogs(empty(), u).differences[0].key).toBe(
      "schema public | authenticated | USAGE",
    );
  });

  test("the report is readable and names the allow-list in verbose mode", () => {
    const t = empty();
    t.privileges = [...SCHEMA_OK, priv({ grantee: "anon" })];
    const r = diffCatalogs(empty(), t);
    expect(formatReport(r)).toContain("PARITY FAILED");
    expect(formatReport(diffCatalogs(empty(), empty()), true)).toContain(
      "PARITY OK",
    );
    expect(formatReport(diffCatalogs(empty(), empty()), true)).toContain(
      "ALLOWED",
    );
  });
});

describe("contentHashSql: the row hash that --content compares", () => {
  const hashOf = async (pg: ReturnType<typeof newPglite>, table: string) =>
    String((await pgliteDb(pg).query(contentHashSql(table)))[0].h);

  test("orders the rows under the C collation, never the database's (two servers with one data set disagreed: auth_events, 2026-12-02)", () => {
    expect(contentHashSql("auth_events")).toContain('COLLATE "C"');
    expect(contentHashSql("blog_posts")).toContain('COLLATE "C"');
  });

  test("the same rows in another physical order hash the same, other rows do not", async () => {
    const pg = newPglite();
    await pg.exec(`
      CREATE TABLE public.a (id int, note text);
      INSERT INTO public.a VALUES (10, 'x'), (1, 'y'), (2, 'z');
      CREATE TABLE public.b (id int, note text);
      INSERT INTO public.b VALUES (2, 'z'), (10, 'x'), (1, 'y');
      CREATE TABLE public.c (id int, note text);
      INSERT INTO public.c VALUES (2, 'z'), (10, 'x'), (1, 'Y');
    `);
    // the statement is the same text for every table: compare through one name
    const a = String((await pgliteDb(pg).query(contentHashSql("a")))[0].h);
    const b = String((await pgliteDb(pg).query(contentHashSql("b")))[0].h);
    const c = String((await pgliteDb(pg).query(contentHashSql("c")))[0].h);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    await pg.close();
  });

  test("the two columns rewrite-urls.sql changes are compared by kind (text, null), nothing else is relaxed", async () => {
    expect(REWRITTEN_COLUMNS.blog_posts).toEqual([
      "cover_image_url",
      "seo_og_image_url",
    ]);
    const pg = newPglite();
    const make = (rows: string) => `
      DROP TABLE IF EXISTS public.blog_posts;
      CREATE TABLE public.blog_posts (id int, title text, cover_image_url text, seo_og_image_url text, updated_at timestamptz);
      INSERT INTO public.blog_posts VALUES ${rows};`;
    await pg.exec(
      make(
        "(1, 'a', 'https://old.insforge.app/api/storage/buckets/blog/objects/x.webp', NULL, '2026-01-01 00:00:00+00'), (2, 'b', NULL, NULL, '2026-01-02 00:00:00+00')",
      ),
    );
    const source = await hashOf(pg, "blog_posts");
    // after the rewrite: another address in the same place: same hash
    await pg.exec(
      make(
        "(1, 'a', 'https://new.example.test/storage/v1/object/public/blog/x.webp', NULL, '2026-01-01 00:00:00+00'), (2, 'b', NULL, NULL, '2026-01-02 00:00:00+00')",
      ),
    );
    expect(await hashOf(pg, "blog_posts")).toBe(source);
    // a column that became NULL, or one that appeared, is a difference
    await pg.exec(
      make(
        "(1, 'a', NULL, NULL, '2026-01-01 00:00:00+00'), (2, 'b', NULL, NULL, '2026-01-02 00:00:00+00')",
      ),
    );
    expect(await hashOf(pg, "blog_posts")).not.toBe(source);
    await pg.exec(
      make(
        "(1, 'a', 'https://new.example.test/x.webp', 'https://new.example.test/y.webp', '2026-01-01 00:00:00+00'), (2, 'b', NULL, NULL, '2026-01-02 00:00:00+00')",
      ),
    );
    expect(await hashOf(pg, "blog_posts")).not.toBe(source);
    // updated_at, the title or any other column is NOT relaxed (rewrite-urls.sql must not touch them)
    await pg.exec(
      make(
        "(1, 'a', 'https://new.example.test/x.webp', NULL, '2026-12-02 00:00:00+00'), (2, 'b', NULL, NULL, '2026-01-02 00:00:00+00')",
      ),
    );
    expect(await hashOf(pg, "blog_posts")).not.toBe(source);
    await pg.close();
  });
});
