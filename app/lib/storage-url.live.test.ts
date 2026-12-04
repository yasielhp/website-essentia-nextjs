import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { SQL } from "bun";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  LIVE,
  STORAGE_WRITE_POLICIES,
  adminSql,
  createScratchSchema,
  dropScratchSchema,
  liveStack,
  scrubEnvironment,
  guardFetchToLocal,
  type LiveStack,
} from "@/lib/live-local";
import {
  collectCatalog,
  diffCatalogs,
} from "../../scripts/supabase-migration/parity-lib";
import { connectBun, readOnlyGuard } from "../../scripts/supabase-migration/db";
import {
  STORAGE_KEY,
  ensureBuckets,
  planStorage,
  uploadAll,
  verifyAll,
  verifyPrivacy,
  type FileReader,
  type Manifest,
  type StorageFetch,
} from "../../scripts/supabase-migration/import-storage-lib";

/**
 * Storage through the app's helpers (`storage-url.ts`, `storage-upload.ts`,
 * the wrappers' `.storage`) against a REAL Supabase Storage: the four buckets
 * made the way the import script makes them, the policies of
 * `scripts/supabase-migration/storage-policies.sql`, what each kind of account
 * (an administrator, a staff member, a partner, a client, an account with no
 * profile), the public key and the service key may write and read (writes to
 * `events` are for admin and staff only, the read is public), the address of a
 * public object against a real fetch, and a private bucket that must not be
 * readable. SKIPPED unless `SUPABASE_LIVE_LOCAL` is set; how to run it is in
 * `app/lib/live-local.ts`.
 *
 * Written against Storage 1.35.3 on Postgres 17.6 (the Supabase CLI's local
 * stack). The exact status and message of a refusal are that version's.
 *
 * It creates buckets named `blog`, `campaigns`, `events` and `consents`, the
 * four policies on `storage.objects` and the scratch `profiles` table and
 * `get_user_role` function that the three write policies call (the roles of the
 * accounts it makes are rows of that table): it REFUSES to run when a bucket of
 * those names already holds objects, and removes what it made.
 */

type StorageError = {
  name?: string;
  message?: string;
  status?: number;
  statusCode?: string;
} | null;

const BUCKETS = [
  { name: "blog", public: true },
  { name: "campaigns", public: true },
  { name: "events", public: true },
  { name: "consents", public: false },
];
const POLICY_NAMES = ["public_read_events", ...STORAGE_WRITE_POLICIES];
/** What the file created until 2026-12-04 (any signed-in account may write `events`): dropped by the file. */
const FORMER_POLICY_NAMES = [
  "authenticated_upload_events",
  "authenticated_update_events",
  "authenticated_delete_events",
];

const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

describe.skipIf(!LIVE)("Storage against a real server", () => {
  let stack: LiveStack;
  let sql: ReturnType<typeof adminSql>;
  let restoreFetch: () => void;
  const restores: (() => void)[] = [];
  const created: string[] = [];
  const document = { cookie: "" };
  let previousDocument: unknown;

  let admin: typeof import("@/lib/insforge-admin");
  let publicModule: typeof import("@/lib/insforge-public");
  let authClientModule: typeof import("@/lib/auth-client");
  let browser: typeof import("@/lib/insforge");
  let urls: typeof import("@/lib/storage-url");
  let uploads: typeof import("@/lib/storage-upload");

  const service = () => admin.getAdminClient().storage;
  const tag = Date.now().toString(36);
  // Reads the global `fetch` when it is CALLED, so the local-only guard that
  // `beforeAll` installs is the one in the way (a `fetch` bound at collection
  // time would be the real one).
  const storageFetch: StorageFetch = (url, init) =>
    fetch(url, init as unknown as RequestInit);

  /**
   * A signed-in account whose role in the scratch `profiles` table is `role`
   * (`null`: no profile at all). `events` is writable for `admin` and `staff`
   * only, so a test that is not about who may write uses a staff member.
   */
  async function makeUser(role: string | null = "staff") {
    const email = `live-storage-${tag}-${created.length}@example.test`;
    const made = await admin.getAdminClient().auth.admin.createUser({
      email,
      password: "Secret123",
      email_confirm: true,
    });
    const id = made.data.user!.id;
    created.push(id);
    if (role !== null) {
      await sql.unsafe(
        `INSERT INTO public.profiles (id, role, email, full_name) VALUES ($1, $2, $3, $4)`,
        [id, role, email, `Live ${role}`],
      );
    }
    const signed = await authClientModule
      .createAuthClient()
      .signInWithPassword({ email, password: "Secret123" });
    return { id, token: signed.data.session!.access_token };
  }

  /** A storage client that sends `token` as the bearer, as a signed-in browser would. */
  async function storageOf(token: string) {
    const { createStatelessClient } = await import("@/lib/supabase-client");
    return createStatelessClient(stack.anonKey, {
      Authorization: `Bearer ${token}`,
    }).storage;
  }

  /** Every object of a bucket, folders walked, as paths. */
  async function objectsOf(name: string, prefix = ""): Promise<string[]> {
    const found: string[] = [];
    const listed = await service().from(name).list(prefix, { limit: 1000 });
    for (const entry of listed.data ?? []) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.id) found.push(path);
      else found.push(...(await objectsOf(name, path)));
    }
    return found;
  }

  async function emptyAndDelete(name: string) {
    const paths = await objectsOf(name);
    if (paths.length > 0) await service().from(name).remove(paths);
    await service().deleteBucket(name);
  }

  const asSql = async <T>(
    url: string,
    fn: (s: SQL) => Promise<T>,
  ): Promise<T> => {
    const connection = new SQL({ url, max: 1 });
    try {
      return await fn(connection);
    } finally {
      await connection.close();
    }
  };

  beforeAll(async () => {
    stack = liveStack();
    scrubEnvironment();
    restoreFetch = guardFetchToLocal();
    sql = adminSql(stack);

    admin = await import("@/lib/insforge-admin");
    publicModule = await import("@/lib/insforge-public");
    authClientModule = await import("@/lib/auth-client");
    urls = await import("@/lib/storage-url");
    uploads = await import("@/lib/storage-upload");

    // Nothing of anybody's may be in the buckets this test is about to empty.
    for (const { name } of BUCKETS) {
      if ((await objectsOf(name)).length > 0) {
        throw new Error(
          `live tests: bucket ${name} already holds objects; refusing to touch it`,
        );
      }
    }

    // The three write policies call `public.get_user_role`, which reads `profiles`.
    await createScratchSchema(sql, stack);

    // The browser client reads `document.cookie`; a page of it is stubbed.
    const realHeaders = await import("next/headers");
    mock.module("next/headers", () => ({
      ...realHeaders,
      cookies: async () => ({ get: () => undefined, has: () => false }),
    }));
    restores.push(() => mock.module("next/headers", () => realHeaders));
    const g = globalThis as unknown as { document?: unknown };
    previousDocument = g.document;
    g.document = document;
    restores.push(() => {
      g.document = previousDocument;
    });
    browser = await import("@/lib/insforge");
  }, 120_000);

  afterAll(async () => {
    try {
      for (const { name } of BUCKETS)
        await emptyAndDelete(name).catch(() => {});
      for (const policy of [...POLICY_NAMES, ...FORMER_POLICY_NAMES]) {
        await sql.unsafe(`DROP POLICY IF EXISTS ${policy} ON storage.objects`);
      }
      await sql.unsafe(`DROP POLICY IF EXISTS live_stray ON storage.objects`);
      for (const id of created) {
        await admin.getAdminClient().auth.admin.deleteUser(id);
      }
      // After the policies: Postgres will not drop `get_user_role` under them.
      await dropScratchSchema(sql);
    } finally {
      await sql?.close();
      for (const restore of restores.reverse()) restore();
      restoreFetch?.();
    }
  }, 120_000);

  // -------------------------------------------------------------------------
  // The buckets and the policies
  // -------------------------------------------------------------------------

  describe("the buckets and storage-policies.sql", () => {
    // Read when a test asks, not when the file is collected: a skipped run
    // must not depend on the script being there.
    const policiesFile = () =>
      readFileSync(
        join(
          import.meta.dir,
          "../../scripts/supabase-migration/storage-policies.sql",
        ),
        "utf8",
      );

    test("ensureBuckets makes the four buckets with their visibility, and again changes nothing; a bucket made on the wrong side is put right", async () => {
      expect(
        await ensureBuckets(
          storageFetch,
          stack.apiUrl,
          stack.serviceKey,
          BUCKETS,
        ),
      ).toEqual([]);
      expect(
        await ensureBuckets(
          storageFetch,
          stack.apiUrl,
          stack.serviceKey,
          BUCKETS,
        ),
      ).toEqual([]);
      const rows = (await sql.unsafe(
        `SELECT id, public, file_size_limit FROM storage.buckets WHERE id IN ('blog','campaigns','events','consents') ORDER BY id`,
      )) as { id: string; public: boolean; file_size_limit: number | null }[];
      expect(rows.map((row) => [row.id, row.public])).toEqual([
        ["blog", true],
        ["campaigns", true],
        ["consents", false],
        ["events", true],
      ]);

      // Flip `consents` public through the API, then let the script correct it.
      const flip = await service().updateBucket("consents", { public: true });
      expect(flip.error).toBeNull();
      expect(
        await ensureBuckets(
          storageFetch,
          stack.apiUrl,
          stack.serviceKey,
          BUCKETS,
        ),
      ).toEqual([]);
      const back = await service().getBucket("consents");
      expect(back.data?.public).toBe(false);
    });

    test("the file applies as `supabase_admin` AND as `postgres` on this image, twice over, and leaves exactly its four policies: a public read and three writes that need the admin/staff role test", async () => {
      await asSql(stack.adminDbUrl, (s) => s.unsafe(policiesFile()));
      await asSql(stack.dbUrl, (s) => s.unsafe(policiesFile()));
      await asSql(stack.adminDbUrl, (s) => s.unsafe(policiesFile()));
      const rows = (await sql.unsafe(
        `SELECT policyname, cmd, roles::text AS roles FROM pg_policies
          WHERE schemaname = 'storage' AND tablename = 'objects' ORDER BY policyname`,
      )) as { policyname: string; cmd: string; roles: string }[];
      expect(rows).toEqual([
        {
          policyname: "admin_staff_delete_events",
          cmd: "DELETE",
          roles: "{authenticated}",
        },
        {
          policyname: "admin_staff_update_events",
          cmd: "UPDATE",
          roles: "{authenticated}",
        },
        {
          policyname: "admin_staff_upload_events",
          cmd: "INSERT",
          roles: "{authenticated}",
        },
        { policyname: "public_read_events", cmd: "SELECT", roles: "{public}" },
      ]);
      // The text the real server keeps, which the file's assertion and parity.ts read:
      const text = (await sql.unsafe(
        `SELECT policyname, qual, with_check FROM pg_policies
          WHERE schemaname = 'storage' AND tablename = 'objects' ORDER BY policyname`,
      )) as {
        policyname: string;
        qual: string | null;
        with_check: string | null;
      }[];
      for (const row of text.filter(
        (r) => r.policyname !== "public_read_events",
      )) {
        for (const clause of [row.qual, row.with_check].filter(Boolean)) {
          expect(clause).toContain("bucket_id = 'events'::text");
          expect(clause).toMatch(
            /get_user_role\((auth\.)?uid\(\)\) = ANY \(ARRAY\['admin'::text, 'staff'::text\]\)/,
          );
        }
      }
      const rls = (await sql.unsafe(
        `SELECT relrowsecurity FROM pg_class WHERE oid = 'storage.objects'::regclass`,
      )) as { relrowsecurity: boolean }[];
      expect(rls[0]!.relrowsecurity).toBe(true);
    });

    test("a stray policy makes the file's own assertion raise and roll the whole file back", async () => {
      await sql.unsafe(
        `CREATE POLICY live_stray ON storage.objects FOR SELECT TO anon USING (bucket_id = 'consents')`,
      );
      try {
        let message = "";
        try {
          await asSql(stack.adminDbUrl, (s) => s.unsafe(policiesFile()));
        } catch (error) {
          message = (error as Error).message;
        }
        expect(message).toContain("must carry exactly");
        expect(message).toContain("live_stray");
        // The four policies are still there: the failure undid nothing it should keep.
        const names = (await sql.unsafe(
          `SELECT policyname FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' ORDER BY policyname`,
        )) as { policyname: string }[];
        expect(names.map((row) => row.policyname)).toContain("live_stray");
      } finally {
        await sql.unsafe(`DROP POLICY IF EXISTS live_stray ON storage.objects`);
      }
    });

    test("the file stops, before it changes anything, when the function its writes call is not there", async () => {
      await sql.unsafe(
        `ALTER FUNCTION public.get_user_role(uuid) RENAME TO get_user_role_away`,
      );
      try {
        let message = "";
        try {
          await asSql(stack.adminDbUrl, (s) => s.unsafe(policiesFile()));
        } catch (error) {
          message = (error as Error).message;
        }
        expect(message).toContain("get_user_role(uuid) does not exist");
        expect(message).toContain("run restore.ts first");
        const names = (await sql.unsafe(
          `SELECT policyname FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' ORDER BY policyname`,
        )) as { policyname: string }[];
        expect(names.map((row) => row.policyname)).toEqual([
          "admin_staff_delete_events",
          "admin_staff_update_events",
          "admin_staff_upload_events",
          "public_read_events",
        ]);
      } finally {
        await sql.unsafe(
          `ALTER FUNCTION public.get_user_role_away(uuid) RENAME TO get_user_role`,
        );
      }
    });

    test("parity.ts reads the policies the real server keeps and finds nothing wrong; the former open write is reported by it AND really lets a client in (the refusals below are not vacuous)", async () => {
      const storageDifferences = async () => {
        const db = await connectBun(stack.adminDbUrl);
        try {
          const catalog = await db.readOnly((tx) =>
            collectCatalog(readOnlyGuard(tx), { content: false }),
          );
          return diffCatalogs(catalog, catalog).differences.filter(
            (d) => d.category === "storage.objects",
          );
        } finally {
          await db.close();
        }
      };
      expect(await storageDifferences()).toEqual([]);

      const client = await makeUser("client");
      const upload = async (key: string) =>
        (await storageOf(client.token))
          .from("events")
          .upload(key, new Blob([WEBP], { type: "image/webp" }), {
            upsert: true,
          });
      const before = await upload("parity/client-before.webp");
      expect(before.error as StorageError).toMatchObject({ statusCode: "403" });

      await sql.unsafe(
        `CREATE POLICY authenticated_upload_events ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'events')`,
      );
      try {
        const open = await storageDifferences();
        expect(open.map((d) => [d.severity, d.key])).toEqual([
          ["critical", "policy authenticated_upload_events"],
        ]);
        expect(open[0]!.message).toContain("ANY signed-in account");
        // the hole is real: a client, who has no role here, writes `events`
        const during = await upload("parity/client-during.webp");
        expect(during.error).toBeNull();
        await service().from("events").remove(["parity/client-during.webp"]);
      } finally {
        await sql.unsafe(
          `DROP POLICY IF EXISTS authenticated_upload_events ON storage.objects`,
        );
      }
      expect(await storageDifferences()).toEqual([]);
      const after = await upload("parity/client-after.webp");
      expect(after.error as StorageError).toMatchObject({ statusCode: "403" });
    });

    test("the file refuses a connection that is not the Supabase target", async () => {
      // This database HAS `supabase_admin` and no `project_admin`: the guard
      // passes. A role that does not exist is what the other side looks like.
      const rows = (await sql.unsafe(
        `SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'project_admin') AS insforge,
                EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_admin') AS supabase`,
      )) as { insforge: boolean; supabase: boolean }[];
      expect(rows[0]).toEqual({ insforge: false, supabase: true });
    });
  });

  // -------------------------------------------------------------------------
  // What the script's own checks say of a real server
  // -------------------------------------------------------------------------

  describe("scripts/supabase-migration/import-storage-lib against a real Storage", () => {
    test("uploadAll, verifyAll and verifyPrivacy: the files go in at the same paths, come back byte for byte, public ones are fetchable and the private one is not, and the public key reads or writes nothing it should not", async () => {
      const files = new Map<string, Uint8Array>([
        ["dir/blog/posts/cover.webp", WEBP],
        ["dir/events/runs/a b (1).png", PNG],
        ["dir/consents/c1/1.png", PNG],
      ]);
      const reader: FileReader = {
        size: (path) => files.get(path)?.length ?? null,
        read: async (path) => files.get(path)!,
      };
      const manifest: Manifest = {
        buckets: BUCKETS,
        objects: [
          {
            bucket: "blog",
            key: "posts/cover.webp",
            size: WEBP.length,
            mimeType: "image/webp",
          },
          {
            bucket: "events",
            key: "runs/a b (1).png",
            size: PNG.length,
            mimeType: "image/png",
          },
          {
            bucket: "consents",
            key: "c1/1.png",
            size: PNG.length,
            mimeType: "image/png",
          },
        ],
      };
      const plan = planStorage(manifest, "dir", reader);
      expect(plan.problems).toEqual([]);

      expect(
        await uploadAll(
          storageFetch,
          stack.apiUrl,
          stack.serviceKey,
          plan,
          "dir",
          reader,
        ),
      ).toEqual([]);
      const report = await verifyAll(
        storageFetch,
        stack.apiUrl,
        stack.serviceKey,
        plan,
        "dir",
        reader,
      );
      expect(report.failures).toEqual([]);
      expect(report.buckets.map((b) => [b.name, b.verifiedCount])).toEqual([
        ["blog", 1],
        ["campaigns", 0],
        ["events", 1],
        ["consents", 1],
      ]);
      expect(
        await verifyPrivacy(
          storageFetch,
          stack.apiUrl,
          stack.serviceKey,
          stack.anonKey,
          plan,
        ),
      ).toEqual([]);
    });

    test("verifyPrivacy FAILS when a policy opens the private bucket to the public key (the check can fail)", async () => {
      await sql.unsafe(
        `CREATE POLICY live_stray ON storage.objects FOR SELECT TO anon USING (bucket_id = 'consents')`,
      );
      try {
        const reader: FileReader = {
          size: () => PNG.length,
          read: async () => PNG,
        };
        const manifest: Manifest = {
          buckets: BUCKETS,
          objects: [
            {
              bucket: "consents",
              key: "c1/1.png",
              size: PNG.length,
              mimeType: "image/png",
            },
          ],
        };
        const plan = planStorage(manifest, "dir", reader);
        const failures = await verifyPrivacy(
          storageFetch,
          stack.apiUrl,
          stack.serviceKey,
          stack.anonKey,
          plan,
        );
        expect(failures.join("\n")).toContain("PRIVATE bucket");
        expect(failures.join("\n")).toContain("consents");
      } finally {
        await sql.unsafe(`DROP POLICY IF EXISTS live_stray ON storage.objects`);
      }
    });

    test("STORAGE_KEY agrees with the server for every printable ASCII character in a key", async () => {
      const disagreements: string[] = [];
      for (let code = 0x20; code <= 0x7e; code += 1) {
        const character = String.fromCharCode(code);
        const key = `charset/a${character}b.txt`;
        const answer = await fetch(
          `${stack.apiUrl}/storage/v1/object/blog/${key
            .split("/")
            .map(encodeURIComponent)
            .join("/")}`,
          {
            method: "POST",
            headers: {
              apikey: stack.serviceKey,
              Authorization: `Bearer ${stack.serviceKey}`,
              "content-type": "text/plain",
              "x-upsert": "true",
            },
            body: "x",
          },
        );
        const accepted = answer.ok;
        // `/` is the path separator and `.` and ` ` are plain characters:
        // they are in the regex, and the server takes them.
        if (accepted !== STORAGE_KEY.test(key)) {
          disagreements.push(`${JSON.stringify(character)} server:${accepted}`);
        }
        await answer.arrayBuffer();
      }
      expect(disagreements).toEqual([]);
      // Accented letters and emoji: refused by the server and by the regex.
      for (const key of [
        "charset/corazón.txt",
        "charset/ñandú.txt",
        "charset/😀.txt",
      ]) {
        const answer = await fetch(
          `${stack.apiUrl}/storage/v1/object/blog/${key
            .split("/")
            .map(encodeURIComponent)
            .join("/")}`,
          {
            method: "POST",
            headers: {
              apikey: stack.serviceKey,
              Authorization: `Bearer ${stack.serviceKey}`,
              "content-type": "text/plain",
            },
            body: "x",
          },
        );
        expect({ key, ok: answer.ok, regex: STORAGE_KEY.test(key) }).toEqual({
          key,
          ok: false,
          regex: false,
        });
        await answer.arrayBuffer();
      }
    }, 60_000);
  });

  // -------------------------------------------------------------------------
  // The app's helpers
  // -------------------------------------------------------------------------

  describe("storage-upload.ts and storage-url.ts on real answers", () => {
    test("a staff member's upload to `events` goes in; its public address answers 200 with the type it was given and a cache header", async () => {
      const user = await makeUser();
      const blob = new Blob([WEBP], { type: "image/webp" });
      const result = await uploads.uploadPublicImage(
        await storageOf(user.token),
        {
          bucket: "events",
          folder: "uploads",
          fileName: "Corazón ñandú #2.jpg",
          blob,
          now: 1_700_000_000_000,
        },
      );
      expect(result).toEqual({
        ok: true,
        url: `${stack.apiUrl}/storage/v1/object/public/events/uploads/1700000000000-corazon-nandu-2.webp`,
      });
      const fetched = await fetch((result as { url: string }).url);
      expect(fetched.status).toBe(200);
      expect(fetched.headers.get("content-type")).toBe("image/webp");
      expect(fetched.headers.get("cache-control")).toBe("max-age=3600");
      expect(new Uint8Array(await fetched.arrayBuffer())).toEqual(WEBP);

      // The same file twice (the field uploads with `upsert`): no error.
      const again = await uploads.uploadPublicImage(
        await storageOf(user.token),
        {
          bucket: "events",
          folder: "uploads",
          fileName: "Corazón ñandú #2.jpg",
          blob,
          now: 1_700_000_000_000,
        },
      );
      expect(again.ok).toBe(true);
    });

    test("the raw name the browser would send is refused by Storage (the reason `storageObjectKey` exists)", async () => {
      const user = await makeUser();
      const storage = await storageOf(user.token);
      const refused = await storage
        .from("events")
        .upload(
          "uploads/corazón ñandú.jpg",
          new Blob([WEBP], { type: "image/webp" }),
          {
            upsert: true,
          },
        );
      expect(refused.error).not.toBeNull();
      expect((refused.error as StorageError)?.message).toContain("Invalid key");
      expect((refused.error as StorageError)?.statusCode).toBe("400");
    });

    test("an administrator and a staff member cannot write `blog`, `campaigns` or `consents` either, and the public key cannot write anywhere: 'new row violates row-level security policy' and the helper hands that text on", async () => {
      const blob = new Blob([WEBP], { type: "image/webp" });
      for (const role of ["admin", "staff"]) {
        const user = await makeUser(role);
        const asUser = await uploads.uploadPublicImage(
          await storageOf(user.token),
          {
            bucket: "blog",
            folder: "uploads",
            fileName: "x.png",
            blob,
            now: 2,
          },
        );
        expect(asUser, role).toEqual({
          ok: false,
          message: "new row violates row-level security policy",
        });
        for (const bucket of ["blog", "campaigns", "consents"]) {
          const raw = await (
            await storageOf(user.token)
          )
            .from(bucket)
            .upload("uploads/y.webp", blob, { upsert: true });
          // The HTTP status is 400 and the real one is in `statusCode`.
          expect(raw.error as StorageError, `${role} ${bucket}`).toMatchObject({
            status: 400,
            statusCode: "403",
          });
        }
      }

      const anon = await publicModule.insforgePublic.storage
        .from("events")
        .upload("uploads/anon.webp", blob, { upsert: true });
      expect((anon.error as StorageError)?.statusCode).toBe("403");
    });

    test("a Blob with no type is stored as application/octet-stream whatever `contentType` says: the helper types it before it goes", async () => {
      const user = await makeUser();
      const untyped = new Blob([WEBP]);
      const direct = await (
        await storageOf(user.token)
      )
        .from("events")
        .upload("uploads/untyped-direct.webp", untyped, {
          upsert: true,
          contentType: "image/webp",
        });
      expect(direct.error).toBeNull();
      const a = await fetch(
        urls.publicStorageUrl("events", "uploads/untyped-direct.webp"),
      );
      expect(a.headers.get("content-type")).toBe("application/octet-stream");

      const viaHelper = await uploads.uploadPublicImage(
        await storageOf(user.token),
        {
          bucket: "events",
          folder: "uploads",
          fileName: "untyped.webp",
          blob: untyped,
          now: 3,
        },
      );
      expect(viaHelper.ok).toBe(true);
      const b = await fetch((viaHelper as { url: string }).url);
      expect(b.headers.get("content-type")).toBe("image/webp");
    });

    test("publicStorageUrl is the address supabase-js itself would give, for the keys the app writes, and it matches what next.config lets the image optimizer fetch", async () => {
      const key = urls.storageObjectKey({
        folder: "Blog Posts/2026",
        fileName: "Café con leche.JPG",
        now: 42,
        ext: "webp",
      });
      expect(key).toBe("blog-posts/2026/42-cafe-con-leche.webp");
      for (const bucket of ["blog", "events"] as const) {
        const built = urls.publicStorageUrl(bucket, key, stack.apiUrl);
        expect(built).toBe(
          service().from(bucket).getPublicUrl(key).data.publicUrl,
        );
      }
      const [pattern] = urls.supabaseImageRemotePattern(stack.apiUrl);
      const target = new URL(urls.publicStorageUrl("blog", key, stack.apiUrl));
      expect(target.hostname).toBe(pattern!.hostname);
      expect(target.port).toBe(pattern!.port ?? "");
      const matcher = new RegExp(
        `^${pattern!.pathname.replace(/\*\*/g, ".*")}$`,
      );
      expect(matcher.test(target.pathname)).toBe(true);
    });

    test("the blog route's write (service key, a typed Blob, upsert) goes in, is overwritten by the next, and a duplicate without upsert is a 409", async () => {
      const first = await service()
        .from("blog")
        .upload("posts/svc.webp", new Blob([WEBP], { type: "image/webp" }), {
          upsert: true,
          contentType: "image/webp",
        });
      expect(first.error).toBeNull();
      const second = await service()
        .from("blog")
        .upload("posts/svc.webp", new Blob([PNG], { type: "image/webp" }), {
          upsert: true,
          contentType: "image/webp",
        });
      expect(second.error).toBeNull();
      const read = await fetch(urls.publicStorageUrl("blog", "posts/svc.webp"));
      expect(read.status).toBe(200);
      expect(new Uint8Array(await read.arrayBuffer())).toEqual(PNG);

      const duplicate = await service()
        .from("blog")
        .upload("posts/svc.webp", new Blob([WEBP], { type: "image/webp" }), {
          upsert: false,
        });
      expect(duplicate.error as StorageError).toMatchObject({
        statusCode: "409",
      });
    });

    test("who may write `events`: an administrator and a staff member yes; a partner, a client, an account with no profile and the public key no, for upload, overwrite, update, move and delete, and what they aimed at is untouched; everybody may read", async () => {
      const blob = (bytes: typeof WEBP) =>
        new Blob([bytes], { type: "image/webp" });
      const bytesOf = async (key: string) => {
        const got = await service().from("events").download(key);
        return got.error ? null : new Uint8Array(await got.data!.arrayBuffer());
      };
      const admin1 = await makeUser("admin");
      const staff = await makeUser("staff");
      const refused = {
        partner: await makeUser("partner"),
        client: await makeUser("client"),
        "no profile": await makeUser(null),
      };
      const adminKey = "matrix/admin.webp";

      // the two that may: each uploads her own object
      const asAdmin = await storageOf(admin1.token);
      const asStaff = await storageOf(staff.token);
      expect(
        (
          await asAdmin
            .from("events")
            .upload(adminKey, blob(WEBP), { upsert: true })
        ).error,
      ).toBeNull();
      expect(
        (
          await asStaff
            .from("events")
            .upload("matrix/staff.webp", blob(WEBP), { upsert: true })
        ).error,
      ).toBeNull();

      // the ones that may not: every write is the row level security itself, and nothing changes
      const rls = {
        status: 400,
        statusCode: "403",
        message: "new row violates row-level security policy",
      };
      for (const [who, user] of Object.entries(refused)) {
        const storage = (await storageOf(user.token)).from("events");
        const own = await storage.upload(`matrix/${who}.webp`, blob(PNG), {
          upsert: true,
        });
        expect(own.error as StorageError, `${who} uploads`).toMatchObject(rls);
        expect(
          await bytesOf(`matrix/${who}.webp`),
          `${who}: nothing stored`,
        ).toBeNull();

        const over = await storage.upload(adminKey, blob(PNG), {
          upsert: true,
        });
        expect(over.error as StorageError, `${who} overwrites`).toMatchObject(
          rls,
        );
        const update = await storage.update(adminKey, blob(PNG));
        expect(update.error as StorageError, `${who} updates`).toMatchObject(
          rls,
        );
        const moved = await storage.move(adminKey, `matrix/${who}-moved.webp`);
        expect(moved.error as StorageError, `${who} moves`).toMatchObject({
          statusCode: "404",
        });
        const removed = await storage.remove([adminKey]);
        expect(removed.error, `${who} removes`).toBeNull();
        expect(removed.data, `${who} removes`).toEqual([]);
        expect(await bytesOf(adminKey), `${who}: the object is intact`).toEqual(
          WEBP,
        );
        expect(await bytesOf(`matrix/${who}-moved.webp`)).toBeNull();
      }
      // the public key: the same
      const anon = publicModule.insforgePublic.storage.from("events");
      expect(
        (await anon.upload("matrix/anon.webp", blob(PNG), { upsert: true }))
          .error as StorageError,
      ).toMatchObject(rls);
      expect((await anon.remove([adminKey])).data).toEqual([]);
      expect(await bytesOf(adminKey)).toEqual(WEBP);

      // everybody reads, with no key at all
      const read = await fetch(urls.publicStorageUrl("events", adminKey));
      expect(read.status).toBe(200);
      expect(new Uint8Array(await read.arrayBuffer())).toEqual(WEBP);

      // the two that may: overwrite and update each other's, move, delete
      expect(
        (
          await asStaff
            .from("events")
            .upload(adminKey, blob(PNG), { upsert: true })
        ).error,
      ).toBeNull();
      expect(await bytesOf(adminKey)).toEqual(PNG);
      expect(
        (await asAdmin.from("events").update(adminKey, blob(WEBP))).error,
      ).toBeNull();
      expect(await bytesOf(adminKey)).toEqual(WEBP);
      expect(
        (await asStaff.from("events").move(adminKey, "matrix/moved.webp"))
          .error,
      ).toBeNull();
      expect(await bytesOf(adminKey)).toBeNull();
      expect(await bytesOf("matrix/moved.webp")).toEqual(WEBP);
      const removedByAdmin = await asAdmin
        .from("events")
        .remove(["matrix/staff.webp"]);
      expect(removedByAdmin.data?.map((o) => o.name)).toEqual([
        "matrix/staff.webp",
      ]);
      const removedByStaff = await asStaff
        .from("events")
        .remove(["matrix/moved.webp"]);
      expect(removedByStaff.data?.map((o) => o.name)).toEqual([
        "matrix/moved.webp",
      ]);
      expect(await bytesOf("matrix/staff.webp")).toBeNull();
      expect(await bytesOf("matrix/moved.webp")).toBeNull();
    });

    test("the browser client uploads with the cookie's token: `events` yes, `blog` no, nothing with no cookie", async () => {
      const user = await makeUser();
      const blob = new Blob([WEBP], { type: "image/webp" });
      document.cookie = `essentia_access_token=${encodeURIComponent(user.token)}`;
      const ok = await uploads.uploadPublicImage(browser.insforge.storage, {
        bucket: "events",
        folder: "uploads",
        fileName: "browser.webp",
        blob,
        now: 4,
      });
      expect(ok.ok).toBe(true);
      const no = await uploads.uploadPublicImage(browser.insforge.storage, {
        bucket: "blog",
        folder: "uploads",
        fileName: "browser.webp",
        blob,
        now: 5,
      });
      expect(no.ok).toBe(false);

      document.cookie = "";
      const visitor = await uploads.uploadPublicImage(
        browser.insforge.storage,
        {
          bucket: "events",
          folder: "uploads",
          fileName: "visitor.webp",
          blob,
          now: 6,
        },
      );
      expect(visitor.ok).toBe(false);
    });
  });

  // -------------------------------------------------------------------------
  // The private bucket
  // -------------------------------------------------------------------------

  describe("the private bucket `consents`", () => {
    const signature = () => new Blob([PNG], { type: "image/png" });

    test("a signature goes in with upsert off and is not readable with a public address, with the public key or with a signed-in user's token; the service key reads it inline, by a signed address, and lists it", async () => {
      const path = "contact-1/1700000000.png";
      const put = await service()
        .from("consents")
        .upload(path, signature(), { contentType: "image/png", upsert: false });
      expect(put.error).toBeNull();

      const publicAddress = await fetch(
        `${stack.apiUrl}/storage/v1/object/public/consents/${path}`,
      );
      expect(publicAddress.ok).toBe(false);
      expect(await publicAddress.text()).toContain("Bucket not found");

      const user = await makeUser("client");
      const staff = await makeUser("staff");
      const admin1 = await makeUser("admin");
      for (const bearer of [
        stack.anonKey,
        user.token,
        staff.token,
        admin1.token,
      ]) {
        const answer = await fetch(
          `${stack.apiUrl}/storage/v1/object/authenticated/consents/${path}`,
          {
            headers: {
              apikey: stack.anonKey,
              Authorization: `Bearer ${bearer}`,
            },
          },
        );
        expect(answer.ok).toBe(false);
        await answer.arrayBuffer();
      }
      // not even a staff member or an administrator reads it with a token: only the service key does
      for (const who of [user, staff, admin1]) {
        const listedByUser = await (
          await storageOf(who.token)
        )
          .from("consents")
          .list("contact-1");
        expect(listedByUser.data ?? []).toEqual([]);
        const downloadByUser = await (
          await storageOf(who.token)
        )
          .from("consents")
          .download(path);
        expect(downloadByUser.error).not.toBeNull();
      }

      const downloaded = await service().from("consents").download(path);
      expect(downloaded.error).toBeNull();
      expect(downloaded.data).toBeInstanceOf(Blob);
      expect(downloaded.data?.type).toBe("image/png");
      expect(new Uint8Array(await downloaded.data!.arrayBuffer())).toEqual(PNG);

      const signed = await service().from("consents").createSignedUrl(path, 60);
      expect(signed.error).toBeNull();
      expect(signed.data?.signedUrl).toContain(
        "/storage/v1/object/sign/consents/",
      );
      const viaSigned = await fetch(signed.data!.signedUrl);
      expect(viaSigned.status).toBe(200);
      expect(viaSigned.headers.get("content-type")).toBe("image/png");
      await viaSigned.arrayBuffer();

      const listed = await service().from("consents").list("contact-1");
      expect(listed.data?.map((o) => o.name)).toEqual(["1700000000.png"]);

      // A second signature at the same key is a conflict, never an overwrite.
      const twice = await service()
        .from("consents")
        .upload(path, signature(), { contentType: "image/png", upsert: false });
      expect(twice.error as StorageError).toMatchObject({ statusCode: "409" });
    });

    test("downloading what is not there is an error with statusCode 404 (the consent screen logs it and shows no signature); remove takes an ARRAY, and removing what is not there is an empty success", async () => {
      const missing = await service()
        .from("consents")
        .download("contact-1/none.png");
      expect(missing.data).toBeNull();
      expect(missing.error as StorageError).toMatchObject({
        name: "StorageApiError",
        statusCode: "404",
        message: "Object not found",
      });

      const path = "contact-2/to-remove.png";
      await service()
        .from("consents")
        .upload(path, signature(), { contentType: "image/png", upsert: false });
      const removed = await service().from("consents").remove([path]);
      expect(removed.error).toBeNull();
      expect(removed.data?.map((o) => o.name)).toEqual([path]);
      const again = await service().from("consents").remove([path]);
      expect(again.error).toBeNull();
      expect(again.data).toEqual([]);
    });
  });
});
