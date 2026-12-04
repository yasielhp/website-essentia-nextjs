import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import {
  LIVE,
  adminSql,
  createScratchSchema,
  dropScratchSchema,
  jwtClaims,
  liveStack,
  mintJwt,
  scrubEnvironment,
  guardFetchToLocal,
  waitForPostgrest,
  type LiveStack,
} from "@/lib/live-local";

/**
 * The four wrappers (`insforge.ts`, `insforge-server.ts`, `insforge-public.ts`,
 * `insforge-admin.ts`) against a REAL PostgREST, GoTrue and Postgres: what a
 * query answers (the types of the values, the error objects, the status
 * codes), what each role may see and do, and what happens to a bad or
 * expired bearer token. SKIPPED unless `SUPABASE_LIVE_LOCAL` is set; how to
 * run it is in `app/lib/live-local.ts`.
 *
 * Image versions this was written against (the local stack of the Supabase
 * CLI): GoTrue 2.186.0, PostgREST 14.3, Storage 1.35.3, Kong 2.8.1,
 * Postgres 17.6. The error CODES below are Postgres's and PostgREST's and are
 * stable; the exact HTTP statuses and messages are PostgREST 14's.
 */

type DbError = {
  code?: string;
  message?: string;
  details?: string | null;
  hint?: string | null;
} | null;
type Answer = {
  data: unknown;
  error: DbError;
  status: number;
  count?: number | null;
};
type Row = Record<string, unknown>;

const STAFF_A = "aaaaaaaa-0000-4000-8000-00000000000a";
const STAFF_B = "bbbbbbbb-0000-4000-8000-00000000000b";

describe.skipIf(!LIVE)("the four wrappers against a real PostgREST", () => {
  let stack: LiveStack;
  let sql: ReturnType<typeof adminSql>;
  let restoreFetch: () => void;
  let restoreHeaders: () => void;
  const cookieJar: Record<string, string> = {};

  let admin: typeof import("@/lib/insforge-admin");
  let publicModule: typeof import("@/lib/insforge-public");
  let authClientModule: typeof import("@/lib/auth-client");
  let serverModule: typeof import("@/lib/insforge-server");

  const users: { id: string; token: string; email: string; role: string }[] =
    [];
  let adminUser: (typeof users)[number];
  let clientUser: (typeof users)[number];

  async function makeUser(role: string): Promise<(typeof users)[number]> {
    const email = `live-wrap-${role}-${Date.now().toString(36)}@example.test`;
    const created = await admin.getAdminClient().auth.admin.createUser({
      email,
      password: "Secret123",
      email_confirm: true,
    });
    const id = created.data.user!.id;
    const inserted = await admin
      .getAdminClient()
      .database.from("profiles")
      .insert([{ id, role, email, full_name: `Live ${role}` }]);
    expect(inserted.error).toBeNull();
    const session = await authClientModule
      .createAuthClient()
      .signInWithPassword({ email, password: "Secret123" });
    const user = {
      id,
      email,
      role,
      token: session.data.session!.access_token,
    };
    users.push(user);
    return user;
  }

  /** The per-request client with `token` in the access cookie, as a request would have it. */
  async function asUser(token: string | null) {
    if (token) cookieJar["essentia_access_token"] = token;
    else delete cookieJar["essentia_access_token"];
    return serverModule.createInsForgeServerClient();
  }

  beforeAll(async () => {
    stack = liveStack();
    scrubEnvironment();
    restoreFetch = guardFetchToLocal();
    const realHeaders = await import("next/headers");
    mock.module("next/headers", () => ({
      ...realHeaders,
      cookies: async () => ({
        get: (name: string) =>
          name in cookieJar ? { name, value: cookieJar[name] } : undefined,
        has: (name: string) => name in cookieJar,
      }),
    }));
    restoreHeaders = () => mock.module("next/headers", () => realHeaders);

    sql = adminSql(stack);
    await createScratchSchema(sql, stack);
    await waitForPostgrest(stack, "live_bookings");
    await waitForPostgrest(stack, "profiles");

    admin = await import("@/lib/insforge-admin");
    publicModule = await import("@/lib/insforge-public");
    authClientModule = await import("@/lib/auth-client");
    serverModule = await import("@/lib/insforge-server");

    adminUser = await makeUser("admin");
    clientUser = await makeUser("client");
  }, 120_000);

  afterAll(async () => {
    try {
      for (const user of users) {
        await admin.getAdminClient().auth.admin.deleteUser(user.id);
      }
      await dropScratchSchema(sql);
    } finally {
      await sql?.close();
      restoreHeaders?.();
      restoreFetch?.();
    }
  }, 60_000);

  // -------------------------------------------------------------------------
  // What a query answers
  // -------------------------------------------------------------------------

  describe("the values that come back", () => {
    test("a row: numeric and bigint as numbers, timestamptz as +00:00 text, arrays and jsonb as JSON, a range as text", async () => {
      const db = admin.getAdminClient().database;
      const inserted = (await db
        .from("live_bookings")
        .insert([
          {
            staff_id: STAFF_A,
            status: "confirmed",
            slot: "[2026-12-05 10:00+00,2026-12-05 11:00+00)",
            starts_at: "2026-12-05T10:00:00.123Z",
            price: 80.5,
            cents: 12345,
            tags: ["a", "b"],
            meta: { x: { y: [1, 2] }, s: "text" },
            day: "2026-12-05",
          },
        ])
        .select()
        .single()) as Answer;
      expect(inserted.error).toBeNull();
      expect(inserted.status).toBe(201);
      const row = inserted.data as Row;
      // The numbers are JSON numbers, never strings: no `Number(x)` is needed
      // and none is lost for a price in euros or cents.
      expect(row.price).toBe(80.5);
      expect(row.cents).toBe(12345);
      expect(typeof row.price).toBe("number");
      // A timestamptz is `+00:00`, not `Z`, and keeps its fraction: the
      // string is not what `toISOString` writes, so a code that compares
      // strings must go through `Date`.
      expect(row.starts_at).toBe("2026-12-05T10:00:00.123+00:00");
      expect(new Date(row.starts_at as string).toISOString()).toBe(
        "2026-12-05T10:00:00.123Z",
      );
      expect(row.day).toBe("2026-12-05");
      expect(row.tags).toEqual(["a", "b"]);
      expect(row.meta).toEqual({ x: { y: [1, 2] }, s: "text" });
      expect(typeof row.slot).toBe("string");
      expect(row.slot).toContain("2026-12-05 10:00:00+00");
    });

    test("a bigint past 2^53 is rounded by JSON itself (nothing in the app stores one)", async () => {
      const db = admin.getAdminClient().database;
      const written = (await db
        .from("live_bookings")
        .insert([
          {
            staff_id: STAFF_B,
            status: "draft",
            slot: "[2026-12-06 10:00+00,2026-12-06 11:00+00)",
            starts_at: "2026-12-06T10:00:00Z",
            price: 1,
            cents: 9007199254740993,
          },
        ])
        .select("cents")
        .single()) as Answer;
      expect((written.data as Row).cents).toBe(9007199254740992);
    });

    test("an updated_at written with milliseconds comes back as the same instant and matches `.eq` in either spelling; one made by now() does not survive a Date round trip", async () => {
      const db = admin.getAdminClient().database;
      const written = new Date("2026-12-07T08:09:10.123Z").toISOString();
      const inserted = (await db
        .from("live_coupons")
        .insert([{ code: "TS-MS", note: written }])
        .select("id")
        .single()) as Answer;
      const id = (inserted.data as Row).id as string;
      expect(
        (
          (await db
            .from("live_coupons")
            .update({ updated_at: written })
            .eq("id", id)) as Answer
        ).error,
      ).toBeNull();

      const read = (await db
        .from("live_coupons")
        .select("updated_at")
        .eq("id", id)
        .single()) as Answer;
      const stored = (read.data as Row).updated_at as string;
      expect(stored).toBe("2026-12-07T08:09:10.123+00:00");
      // What the coupon and promo reads do (`instant()`), then what the next
      // save sends back as `expectedUpdatedAt`.
      expect(new Date(stored).toISOString()).toBe(written);
      for (const spelling of [written, stored]) {
        const match = (await db
          .from("live_coupons")
          .select("id")
          .eq("id", id)
          .eq("updated_at", spelling)) as Answer;
        expect({ spelling, rows: (match.data as Row[]).length }).toEqual({
          spelling,
          rows: 1,
        });
      }

      // A database-made `now()` has microseconds. `Date` keeps three digits,
      // so the round trip no longer matches: this is why the code that
      // guards an edit by `updated_at` writes the column itself, with
      // `toISOString`, and never trusts a default.
      await sql.unsafe(
        `UPDATE public.live_coupons SET updated_at = timestamptz '2026-12-07 08:09:10.123456+00' WHERE id = '${id}'`,
      );
      const micro = (await db
        .from("live_coupons")
        .select("updated_at")
        .eq("id", id)
        .single()) as Answer;
      const microText = (micro.data as Row).updated_at as string;
      expect(microText).toBe("2026-12-07T08:09:10.123456+00:00");
      const viaDate = new Date(microText).toISOString();
      const lost = (await db
        .from("live_coupons")
        .select("id")
        .eq("id", id)
        .eq("updated_at", viaDate)) as Answer;
      expect((lost.data as Row[]).length).toBe(0);
    });
  });

  describe("the query builder", () => {
    const db = () => admin.getAdminClient().database;

    test("insert, update with a returning, upsert on a conflict column, delete with a returning", async () => {
      const inserted = (await db()
        .from("live_coupons")
        .insert([{ code: "QB-1", uses: 1 }])
        .select()) as Answer;
      expect(inserted.error).toBeNull();
      expect((inserted.data as Row[])[0]).toMatchObject({
        code: "QB-1",
        uses: 1,
      });

      const updated = (await db()
        .from("live_coupons")
        .update({ uses: 5 })
        .eq("code", "QB-1")
        .select("code, uses")) as Answer;
      expect(updated.data).toEqual([{ code: "QB-1", uses: 5 }]);

      // Nothing matched: no error, an empty list.
      const none = (await db()
        .from("live_coupons")
        .update({ uses: 9 })
        .eq("code", "QB-NOPE")
        .select("code")) as Answer;
      expect(none.error).toBeNull();
      expect(none.data).toEqual([]);

      const upserted = (await db()
        .from("live_coupons")
        .upsert([{ code: "QB-1", uses: 7, note: "upserted" }], {
          onConflict: "code",
        })
        .select("code, uses, note")) as Answer;
      expect(upserted.error).toBeNull();
      expect(upserted.data).toEqual([
        { code: "QB-1", uses: 7, note: "upserted" },
      ]);
      const again = (await db()
        .from("live_coupons")
        .select("id", { count: "exact", head: true })
        .eq("code", "QB-1")) as Answer;
      expect(again.count).toBe(1);

      const removed = (await db()
        .from("live_coupons")
        .delete()
        .eq("code", "QB-1")
        .select("code")) as Answer;
      expect(removed.data).toEqual([{ code: "QB-1" }]);
    });

    test(".single() and .maybeSingle(): PGRST116 for none or many, null for none", async () => {
      await db()
        .from("live_coupons")
        .insert([
          { code: "SG-1", note: "x" },
          { code: "SG-2", note: "x" },
        ]);
      const none = (await db()
        .from("live_coupons")
        .select("id")
        .eq("code", "SG-NOPE")
        .single()) as Answer;
      expect(none.data).toBeNull();
      expect(none.error?.code).toBe("PGRST116");
      expect(none.status).toBe(406);
      expect(none.error?.details).toBe("The result contains 0 rows");

      const many = (await db()
        .from("live_coupons")
        .select("id")
        .eq("note", "x")
        .single()) as Answer;
      expect(many.error?.code).toBe("PGRST116");
      expect(many.error?.details).toBe("The result contains 2 rows");

      const maybeNone = (await db()
        .from("live_coupons")
        .select("id")
        .eq("code", "SG-NOPE")
        .maybeSingle()) as Answer;
      expect(maybeNone.error).toBeNull();
      expect(maybeNone.data).toBeNull();

      const maybeMany = (await db()
        .from("live_coupons")
        .select("id")
        .eq("note", "x")
        .maybeSingle()) as Answer;
      expect(maybeMany.error?.code).toBe("PGRST116");

      await db().from("live_coupons").delete().in("code", ["SG-1", "SG-2"]);
    });

    test("count with head, .or, .in, .order and .limit", async () => {
      await db()
        .from("live_coupons")
        .insert([
          { code: "Q-A", uses: 3 },
          { code: "Q-B", uses: 1 },
          { code: "Q-C", uses: 2 },
          { code: "Q-D", uses: 2 },
        ]);
      const head = (await db()
        .from("live_coupons")
        .select("id", { count: "exact", head: true })
        .like("code", "Q-%")) as Answer;
      expect(head.count).toBe(4);
      expect(head.data).toBeNull();
      expect(head.status).toBe(200);

      const or = (await db()
        .from("live_coupons")
        .select("code")
        .or("code.eq.Q-A,uses.eq.1")
        .order("code")) as Answer;
      expect(or.data).toEqual([{ code: "Q-A" }, { code: "Q-B" }]);

      const list = (await db()
        .from("live_coupons")
        .select("code")
        .in("code", ["Q-A", "Q-C", "Q-D", "Q-NONE"])
        .order("uses", { ascending: false })
        .order("code", { ascending: true })
        .limit(2)) as Answer;
      expect(list.data).toEqual([{ code: "Q-A" }, { code: "Q-C" }]);

      const contains = (await db()
        .from("live_bookings")
        .select("id")
        .contains("tags", ["a"])
        .limit(1)) as Answer;
      expect(contains.error).toBeNull();
      expect((contains.data as Row[]).length).toBe(1);

      await db().from("live_coupons").delete().like("code", "Q-%");
    });

    test("a list of ids in the address: where this gateway starts to refuse, and that selectInChunks stays under it", async () => {
      const { selectInChunks } = await import("@/lib/chunk-ids");
      const ids = Array.from({ length: 1000 }, () => crypto.randomUUID());
      // 100 ids are about 4 KB of address: well inside the gateway's buffer.
      const small = (await db()
        .from("live_docs")
        .select("id")
        .in("owner", ids.slice(0, 100))) as Answer;
      expect(small.error).toBeNull();

      // A thousand are about 40 KB: Kong's default request-line buffer is 8 KB.
      const big = (await db()
        .from("live_docs")
        .select("id")
        .in("owner", ids)) as Answer;
      // 414 from Kong ("URI too long"): between 220 and 250 ids on this stack.
      expect(big.error).not.toBeNull();
      expect(big.status).toBe(414);

      // The chunked read goes through, a hundred at a time, and answers whole.
      const chunked = await selectInChunks<{ id: number }, { message: string }>(
        ids,
        (slice) =>
          db()
            .from("live_docs")
            .select("id")
            .in("owner", slice) as PromiseLike<{
            data: { id: number }[] | null;
            error: { message: string } | null;
          }>,
      );
      expect(chunked.error).toBeNull();
      expect(chunked.data).toEqual([]);
    });
  });

  // -------------------------------------------------------------------------
  // The error objects
  // -------------------------------------------------------------------------

  describe("the error objects the code reads", () => {
    const db = () => admin.getAdminClient().database;

    test("a missing table is PGRST205 (404), a missing column 42703 (400), a missing function PGRST202 (404)", async () => {
      const table = (await db()
        .from("live_no_such_table")
        .select("*")) as Answer;
      expect(table.error?.code).toBe("PGRST205");
      expect(table.status).toBe(404);
      expect(table.error?.message).toContain("live_no_such_table");

      const column = (await db()
        .from("live_bookings")
        .select("coupon_id")) as Answer;
      expect(column.error?.code).toBe("42703");
      expect(column.status).toBe(400);
      expect(column.error?.message).toContain("coupon_id");
      expect(column.error?.message).toContain("does not exist");
      // The very error `isMissingCouponColumn` is written for.
      const { isMissingCouponColumn } =
        await import("@/lib/coupons/checkout-coupon");
      expect(isMissingCouponColumn(column.error)).toBe(true);

      const fn = (await db().rpc("live_no_such_function", {})) as Answer;
      expect(fn.error?.code).toBe("PGRST202");
      expect(fn.status).toBe(404);
    });

    test("a unique violation is 23505 (409)", async () => {
      await db()
        .from("live_coupons")
        .insert([{ code: "DUP-1" }]);
      const twice = (await db()
        .from("live_coupons")
        .insert([{ code: "DUP-1" }])) as Answer;
      expect(twice.error?.code).toBe("23505");
      expect(twice.status).toBe(409);
      expect(twice.error?.details).toContain("DUP-1");
      await db().from("live_coupons").delete().eq("code", "DUP-1");
    });

    test("the exclusion constraint is 23P01, and isSlotTaken still reads it", async () => {
      const { isSlotTaken } = await import("@/lib/bookings/slot-taken");
      const slot = (from: string, to: string) =>
        `[2026-12-10 ${from}+00,2026-12-10 ${to}+00)`;
      const first = (await db()
        .from("live_bookings")
        .insert([
          {
            staff_id: STAFF_A,
            status: "confirmed",
            slot: slot("10:00", "11:00"),
            starts_at: "2026-12-10T10:00:00Z",
            price: 1,
          },
        ])) as Answer;
      expect(first.error).toBeNull();

      const overlap = (await db()
        .from("live_bookings")
        .insert([
          {
            staff_id: STAFF_A,
            status: "pending",
            slot: slot("10:30", "11:30"),
            starts_at: "2026-12-10T10:30:00Z",
            price: 1,
          },
        ])) as Answer;
      expect(overlap.error?.code).toBe("23P01");
      expect(overlap.status).toBe(400);
      expect(overlap.error?.message).toContain("live_bookings_no_overlap");
      expect(isSlotTaken(overlap.error)).toBe(true);
      // The same error with the code taken away is still read by the name of
      // the constraint, which the real app's migration spells `bookings_no_overlap`.
      expect(
        isSlotTaken({
          message:
            'conflicting key value violates exclusion constraint "bookings_no_overlap"',
        }),
      ).toBe(true);

      // Back to back is fine (half-open ranges), another professional is
      // fine, and a draft or a cancelled one never holds the hour.
      for (const row of [
        { staff: STAFF_A, status: "pending", from: "11:00", to: "12:00" },
        { staff: STAFF_B, status: "pending", from: "10:00", to: "11:00" },
        { staff: STAFF_A, status: "draft", from: "10:00", to: "11:00" },
        { staff: STAFF_A, status: "cancelled", from: "10:00", to: "11:00" },
      ]) {
        const ok = (await db()
          .from("live_bookings")
          .insert([
            {
              staff_id: row.staff,
              status: row.status,
              slot: slot(row.from, row.to),
              starts_at: "2026-12-10T10:00:00Z",
              price: 1,
            },
          ])) as Answer;
        expect({ row, error: ok.error }).toEqual({ row, error: null });
      }
    });

    test("a CHECK violation is 23514 (400)", async () => {
      const bad = (await db()
        .from("profiles")
        .insert([{ id: crypto.randomUUID(), role: "superhero" }])) as Answer;
      expect(bad.error?.code).toBe("23514");
      expect(bad.status).toBe(400);
      expect(bad.error?.message).toContain("profiles_role_check");
    });

    test("a NOT NULL violation is 23502 and an invalid uuid 22P02", async () => {
      const notNull = (await db()
        .from("live_coupons")
        .insert([{ uses: 1 }])) as Answer;
      expect(notNull.error?.code).toBe("23502");
      const uuid = (await db()
        .from("live_docs")
        .select("id")
        .eq("owner", "not-a-uuid")) as Answer;
      expect(uuid.error?.code).toBe("22P02");
      expect(uuid.status).toBe(400);
    });

    test("rpc: what each return type of the app's own functions looks like (uuid and text are strings, boolean a boolean, jsonb an object, void is 204 with no data, a table is a list), and a null argument", async () => {
      const uuid = (await db().rpc("live_uuid")) as Answer;
      expect(uuid.data).toBe("11111111-2222-4333-8444-555555555555");
      const bool = (await db().rpc("live_bool", { p: false })) as Answer;
      expect(bool.data).toBe(true);
      const json = (await db().rpc("live_json")) as Answer;
      expect(json.data).toEqual({ a: [1, 2], b: null });
      const none = (await db().rpc("live_void")) as Answer;
      expect(none.error).toBeNull();
      expect(none.status).toBe(204);
      expect(none.data).toBeNull();
      const rows = (await db().rpc("live_rows")) as Answer;
      expect(rows.data).toEqual([
        { n: 1, label: "one" },
        { n: 2, label: "two" },
      ]);
      const nulls = (await db().rpc("live_nulls", {
        p_a: null,
        p_b: null,
      })) as Answer;
      expect(nulls.error).toBeNull();
      expect(nulls.data).toBe("null-a:null-b");
    });

    test("rpc: with arguments, with none, and the answer is the bare value", async () => {
      await db()
        .from("live_coupons")
        .insert([{ code: "RPC-1", uses: 0 }]);
      const withArgs = (await db().rpc("live_reserve_coupon", {
        p_code: "RPC-1",
        p_delta: 2,
      })) as Answer;
      expect(withArgs.error).toBeNull();
      expect(withArgs.data).toBe("ok");
      const missing = (await db().rpc("live_reserve_coupon", {
        p_code: "RPC-NOPE",
        p_delta: 1,
      })) as Answer;
      expect(missing.data).toBe("not_found");
      const noArgs = (await db().rpc("live_ping")) as Answer;
      expect(noArgs.data).toBe("pong");
      // A wrong argument list is a PGRST202 too: the function is looked up by
      // its argument NAMES.
      const wrongNames = (await db().rpc("live_reserve_coupon", {
        code: "RPC-1",
      })) as Answer;
      expect(wrongNames.error?.code).toBe("PGRST202");
      await db().from("live_coupons").delete().eq("code", "RPC-1");
    });
  });

  // -------------------------------------------------------------------------
  // Who sees what
  // -------------------------------------------------------------------------

  describe("row level security and grants, role by role", () => {
    test("the anonymous client reads only what a policy lets it", async () => {
      await admin
        .getAdminClient()
        .database.from("service_settings")
        .insert([
          { title: "Live on", active: true },
          { title: "Live off", active: false },
        ]);
      const anon = (await publicModule.insforgePublic.database
        .from("service_settings")
        .select("title")
        .like("title", "Live %")) as Answer;
      expect(anon.error).toBeNull();
      expect(anon.data).toEqual([{ title: "Live on" }]);

      const service = (await admin
        .getAdminClient()
        .database.from("service_settings")
        .select("title")
        .like("title", "Live %")
        .order("title")) as Answer;
      expect(service.data).toEqual([
        { title: "Live off" },
        { title: "Live on" },
      ]);

      const client = await asUser(clientUser.token);
      const asClient = (await client.database
        .from("service_settings")
        .select("title")
        .like("title", "Live %")) as Answer;
      expect(asClient.data).toEqual([{ title: "Live on" }]);
      const staff = await asUser(adminUser.token);
      const asStaff = (await staff.database
        .from("service_settings")
        .select("title")
        .like("title", "Live %")
        .order("title")) as Answer;
      expect(asStaff.data).toEqual([
        { title: "Live off" },
        { title: "Live on" },
      ]);
    });

    test("a policy that calls a SECURITY DEFINER function sees the caller: a client reads her own profile, an administrator all", async () => {
      const client = await asUser(clientUser.token);
      const mine = (await client.database
        .from("profiles")
        .select("id, role")
        .order("id")) as Answer;
      expect(mine.error).toBeNull();
      expect(mine.data).toEqual([{ id: clientUser.id, role: "client" }]);

      const staff = await asUser(adminUser.token);
      const all = (await staff.database
        .from("profiles")
        .select("id")
        .in("id", [adminUser.id, clientUser.id])) as Answer;
      expect((all.data as Row[]).map((row) => row.id).sort()).toEqual(
        [adminUser.id, clientUser.id].sort(),
      );

      // No token at all: the public key sees no profile.
      const anon = (await publicModule.insforgePublic.database
        .from("profiles")
        .select("id")) as Answer;
      expect(anon.error).toBeNull();
      expect(anon.data).toEqual([]);
    });

    test("get_user_role answers the caller's own role and null for anybody else's", async () => {
      const staff = await asUser(adminUser.token);
      const own = (await staff.database.rpc("get_user_role", {
        p_user: adminUser.id,
      })) as Answer;
      expect(own.data).toBe("admin");
      const other = (await staff.database.rpc("get_user_role", {
        p_user: clientUser.id,
      })) as Answer;
      expect(other.data).toBeNull();
      // The public key may not call it at all.
      const anon = (await publicModule.insforgePublic.database.rpc(
        "get_user_role",
        { p_user: adminUser.id },
      )) as Answer;
      expect(anon.error?.code).toBe("42501");
      expect(anon.status).toBe(401);
    });

    test("a signed-in user's own rows: a policy with a CHECK refuses another owner's", async () => {
      const client = await asUser(clientUser.token);
      const own = (await client.database
        .from("live_docs")
        .insert([{ id: 1, owner: clientUser.id, body: "mine" }])
        .select()) as Answer;
      expect(own.error).toBeNull();
      const theirs = (await client.database
        .from("live_docs")
        .insert([{ id: 2, owner: adminUser.id, body: "not mine" }])) as Answer;
      expect(theirs.error?.code).toBe("42501");
      expect(theirs.error?.message).toContain("row-level security");
      const staff = await asUser(adminUser.token);
      const seen = (await staff.database
        .from("live_docs")
        .select("id")) as Answer;
      expect(seen.data).toEqual([]);
    });

    test("a closed table (RLS on, no policy, writes revoked): empty to the browser roles, refused on a write, whole to the service key", async () => {
      const anon = (await publicModule.insforgePublic.database
        .from("live_closed")
        .select("*")) as Answer;
      expect(anon.error).toBeNull();
      expect(anon.data).toEqual([]);
      const user = await asUser(clientUser.token);
      const authed = (await user.database
        .from("live_closed")
        .select("*")) as Answer;
      expect(authed.data).toEqual([]);

      // PostgREST answers a refused privilege 401 to the anonymous role (a
      // challenge for credentials) and 403 to a signed-in one.
      for (const [client, status] of [
        [publicModule.insforgePublic, 401],
        [user, 403],
      ] as const) {
        const write = (await client.database
          .from("live_closed")
          .insert([{ id: 9, secret: "x" }])) as Answer;
        expect(write.error?.code).toBe("42501");
        expect(write.error?.message).toContain("permission denied");
        expect(write.status).toBe(status);
        const update = (await client.database
          .from("live_closed")
          .update({ secret: "x" })
          .eq("id", 1)) as Answer;
        expect(update.error?.code).toBe("42501");
        const remove = (await client.database
          .from("live_closed")
          .delete()
          .eq("id", 1)) as Answer;
        expect(remove.error?.code).toBe("42501");
      }

      const service = (await admin
        .getAdminClient()
        .database.from("live_closed")
        .select("secret")) as Answer;
      expect(service.data).toEqual([
        { secret: "only the service key reads this" },
      ]);
    });

    test("a function revoked from PUBLIC, anon and authenticated: 42501 for both browser roles, callable with the service key", async () => {
      const args = { p_code: "NOPE", p_delta: 1 };
      const anon = (await publicModule.insforgePublic.database.rpc(
        "live_reserve_coupon",
        args,
      )) as Answer;
      expect(anon.error?.code).toBe("42501");
      expect(anon.error?.message).toContain("permission denied for function");
      expect(anon.status).toBe(401);
      const user = await asUser(clientUser.token);
      const authed = (await user.database.rpc(
        "live_reserve_coupon",
        args,
      )) as Answer;
      expect(authed.error?.code).toBe("42501");
      expect(authed.status).toBe(403);
      const service = (await admin
        .getAdminClient()
        .database.rpc("live_reserve_coupon", args)) as Answer;
      expect(service.error).toBeNull();
      expect(service.data).toBe("not_found");
    });

    test("the stack's default privileges: a table made with no REVOKE is writable with the PUBLIC key", async () => {
      const acl = (await sql.unsafe(
        `SELECT has_table_privilege('anon', 'public.live_open_by_default', 'INSERT') AS anon_insert,
                has_table_privilege('authenticated', 'public.live_open_by_default', 'DELETE') AS auth_delete,
                has_table_privilege('service_role', 'public.live_open_by_default', 'INSERT') AS svc_insert,
                has_table_privilege('anon', 'public.live_closed', 'INSERT') AS closed_insert`,
      )) as Row[];
      // This is the plan's "silent risk", seen: nothing in this repository
      // would notice a restored table that kept these.
      expect(acl[0]).toEqual({
        anon_insert: true,
        auth_delete: true,
        svc_insert: true,
        closed_insert: false,
      });
      const write = (await publicModule.insforgePublic.database
        .from("live_open_by_default")
        .insert([{ id: 1, note: "written with the public key" }])) as Answer;
      expect(write.error).toBeNull();
      expect(write.status).toBe(201);
    });
  });

  // -------------------------------------------------------------------------
  // A bad or expired bearer
  // -------------------------------------------------------------------------

  describe("an expired or garbage bearer token", () => {
    const get = async (token: string) => {
      const answer = await fetch(
        `${stack.apiUrl}/rest/v1/service_settings?select=id&limit=1`,
        {
          headers: { apikey: stack.anonKey, Authorization: `Bearer ${token}` },
        },
      );
      return {
        status: answer.status,
        body: JSON.parse(await answer.text()) as Row,
      };
    };

    test("PostgREST refuses an expired token with 401 PGRST303 and a malformed one with 401 PGRST301", async () => {
      const expired = mintJwt(stack, {
        sub: adminUser.id,
        role: "authenticated",
        aud: "authenticated",
        exp: Math.floor(Date.now() / 1000) - 60,
      });
      const a = await get(expired);
      expect(a.status).toBe(401);
      expect(a.body.code).toBe("PGRST303");
      expect(a.body.message).toBe("JWT expired");

      const b = await get("garbage");
      expect(b.status).toBe(401);
      expect(b.body.code).toBe("PGRST301");

      // A token signed with another secret: the signature is what is wrong.
      const forged = mintJwt(
        stack,
        { role: "service_role", exp: Math.floor(Date.now() / 1000) + 3600 },
        { secret: "another-secret-that-is-at-least-32-chars-long" },
      );
      const c = await get(forged);
      expect(c.status).toBe(401);
      expect(c.body.code).toBe("PGRST301");
    });

    test("the per-request server client sends the cookie's token as it is: an expired cookie FAILS the read, it does not fall back to the public key (proxy.ts renews the cookie before the page)", async () => {
      const expired = mintJwt(stack, {
        sub: adminUser.id,
        role: "authenticated",
        aud: "authenticated",
        exp: Math.floor(Date.now() / 1000) - 60,
      });
      const client = await asUser(expired);
      expect(client.accessToken).toBe(expired);
      const answer = (await client.database
        .from("service_settings")
        .select("id")
        .limit(1)) as Answer;
      expect(answer.status).toBe(401);
      expect(answer.error?.code).toBe("PGRST303");
      cookieJar["essentia_access_token"] = "";
      delete cookieJar["essentia_access_token"];
    });

    test("the anonymous client has no cookie to go wrong: the public pages read as a visitor whatever the browser holds", async () => {
      const answer = (await publicModule.insforgePublic.database
        .from("service_settings")
        .select("id")
        .limit(1)) as Answer;
      expect(answer.error).toBeNull();
      expect(answer.status).toBe(200);
    });

    test("a token whose session was revoked still works against PostgREST until it expires (the JWT is checked by signature and expiry only); the Auth server says no", async () => {
      const email = `live-revoked-${Date.now().toString(36)}@example.test`;
      const created = await admin.getAdminClient().auth.admin.createUser({
        email,
        password: "Secret123",
        email_confirm: true,
      });
      users.push({
        id: created.data.user!.id,
        email,
        role: "none",
        token: "",
      });
      const signed = await authClientModule
        .createAuthClient()
        .signInWithPassword({ email, password: "Secret123" });
      const token = signed.data.session!.access_token;
      const out = await admin
        .getAdminClient()
        .auth.admin.signOut(token, "local");
      expect(out.error).toBeNull();

      const stillWorks = await get(token);
      expect(stillWorks.status).toBe(200);
      const asked = await authClientModule.createAuthClient().getUser(token);
      expect(asked.data.user).toBeNull();
      expect(asked.error).not.toBeNull();
    });
  });

  // -------------------------------------------------------------------------
  // retry: false
  // -------------------------------------------------------------------------

  describe("retry: false", () => {
    test("a stateless client makes ONE request when the server says 503; supabase-js's own default would make four and take seconds", async () => {
      const { createClient } = await import("@supabase/supabase-js");
      const { createStatelessClient } = await import("@/lib/supabase-client");
      let hits = 0;
      const server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch() {
          hits += 1;
          return new Response(JSON.stringify({ message: "down" }), {
            status: 503,
            headers: { "content-type": "application/json" },
          });
        },
      });
      const saved = process.env.NEXT_PUBLIC_SUPABASE_URL;
      process.env.NEXT_PUBLIC_SUPABASE_URL = `http://127.0.0.1:${server.port}`;
      try {
        const client = createStatelessClient("k");
        const started = Date.now();
        const read = (await client["rest"].from("x").select("*")) as Answer;
        expect(read.status).toBe(503);
        expect(hits).toBe(1);
        expect(Date.now() - started).toBeLessThan(1000);

        hits = 0;
        const write = (await client["rest"]
          .from("x")
          .insert({ a: 1 })) as Answer;
        expect(write.status).toBe(503);
        expect(hits).toBe(1);

        hits = 0;
        const plain = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, "k", {
          auth: { persistSession: false },
        });
        const slow = (await plain["rest"].from("x").select("*")) as Answer;
        expect(slow.status).toBe(503);
        expect(hits).toBeGreaterThan(1);
      } finally {
        process.env.NEXT_PUBLIC_SUPABASE_URL = saved;
        server.stop(true);
      }
    }, 30_000);
  });

  // -------------------------------------------------------------------------
  // CORS: the browser client calls the API from the site's own origin
  // -------------------------------------------------------------------------

  describe("the preflight of the requests the browser client makes", () => {
    const origin = "https://www.example-site.test";
    const preflight = async (
      path: string,
      method: string,
      headers: string[],
    ) => {
      const answer = await fetch(`${stack.apiUrl}${path}`, {
        method: "OPTIONS",
        headers: {
          Origin: origin,
          "Access-Control-Request-Method": method,
          "Access-Control-Request-Headers": headers.join(","),
        },
      });
      await answer.arrayBuffer();
      return answer;
    };

    test("PostgREST and Storage answer a preflight from any origin and allow every header supabase-js sends (Prefer, Content-Profile, x-upsert, cache-control...), and Content-Range, which a `count` reads, is exposed", async () => {
      const cases: [string, string, string[]][] = [
        [
          "/rest/v1/profiles",
          "GET",
          ["apikey", "authorization", "x-client-info", "accept-profile"],
        ],
        [
          "/rest/v1/profiles",
          "POST",
          [
            "apikey",
            "authorization",
            "content-type",
            "prefer",
            "content-profile",
          ],
        ],
        [
          "/rest/v1/profiles",
          "PATCH",
          ["apikey", "authorization", "content-type", "prefer"],
        ],
        [
          "/rest/v1/rpc/get_user_role",
          "POST",
          ["apikey", "authorization", "content-type"],
        ],
        [
          "/storage/v1/object/events/a.png",
          "POST",
          [
            "apikey",
            "authorization",
            "x-client-info",
            "x-upsert",
            "cache-control",
            "content-type",
          ],
        ],
        [
          "/storage/v1/object/events",
          "DELETE",
          ["apikey", "authorization", "content-type"],
        ],
      ];
      for (const [path, method, headers] of cases) {
        const answer = await preflight(path, method, headers);
        const allowed = (
          answer.headers.get("access-control-allow-headers") ?? ""
        )
          .toLowerCase()
          .split(",")
          .map((h) => h.trim());
        expect({ path, method, status: answer.status }).toEqual({
          path,
          method,
          status: 200,
        });
        expect(answer.headers.get("access-control-allow-origin")).toBe("*");
        for (const header of headers) {
          expect({ path, header, allowed: allowed.includes(header) }).toEqual({
            path,
            header,
            allowed: true,
          });
        }
        expect(
          (answer.headers.get("access-control-allow-methods") ?? "").split(","),
        ).toContain(method);
      }
      // A table path, not the root: on the VPS's gateway (Kong 3.9.3 with the
      // template's routes) the OpenAPI root `/rest/v1/` is admin only and its
      // 403 carries no CORS headers. A missing table still goes through the
      // route a real query takes (404 PGRST205), with the gateway's CORS headers.
      const real = await fetch(
        `${stack.apiUrl}/rest/v1/live_cors_probe?select=id`,
        {
          headers: { Origin: origin, apikey: stack.anonKey },
        },
      );
      await real.arrayBuffer();
      expect(real.headers.get("access-control-expose-headers")).toContain(
        "Content-Range",
      );
    });
  });

  // -------------------------------------------------------------------------
  // The browser client
  // -------------------------------------------------------------------------

  describe("the browser client, with the token in a cookie of the page", () => {
    test("a signed-in page queries as the user; with no cookie it queries as a visitor; with an expired one it falls back to the visitor after its refresh fails", async () => {
      const documentStub = { cookie: "" };
      const g = globalThis as unknown as { document?: unknown };
      const previous = g.document;
      g.document = documentStub;
      try {
        const cookie = (value: string) =>
          `essentia_access_token=${encodeURIComponent(value)}`;
        // The refresh endpoint is a relative address and has no server here:
        // the provider treats that failure as "no token".
        const fresh = await import("@/lib/insforge");
        documentStub.cookie = cookie(clientUser.token);
        const mine = (await fresh.insforge.database
          .from("profiles")
          .select("id")) as Answer;
        expect(mine.error).toBeNull();
        expect(mine.data).toEqual([{ id: clientUser.id }]);

        documentStub.cookie = "";
        const visitor = (await fresh.insforge.database
          .from("profiles")
          .select("id")) as Answer;
        expect(visitor.error).toBeNull();
        expect(visitor.data).toEqual([]);

        const expired = mintJwt(stack, {
          sub: clientUser.id,
          role: "authenticated",
          aud: "authenticated",
          exp: Math.floor(Date.now() / 1000) - 60,
        });
        documentStub.cookie = cookie(expired);
        const fallback = (await fresh.insforge.database
          .from("service_settings")
          .select("id")
          .limit(1)) as Answer;
        expect(fallback.error).toBeNull();
        expect(fallback.status).toBe(200);
        expect(jwtClaims(expired).role).toBe("authenticated");
      } finally {
        g.document = previous;
      }
    }, 30_000);
  });
});
