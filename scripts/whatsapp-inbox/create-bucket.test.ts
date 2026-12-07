import { describe, expect, test } from "bun:test";
import { WHATSAPP_MEDIA_BUCKET as BUCKET } from "../../app/lib/whatsapp/inbox/bucket";
import { MAX_MEDIA_BYTES } from "../../app/lib/whatsapp/inbox/types";
import {
  BUCKET_FILE_SIZE_LIMIT,
  createAndVerify,
  describePlan,
  ensurePrivateBucket,
  probeServiceKey,
  type StorageFetch,
} from "./create-bucket-lib";

/**
 * The script that makes the inbox's private bucket, run against a fake Storage
 * API (a `fetch` that keeps buckets and objects in memory and answers the way
 * Storage does), never a real one. What matters: it makes the bucket private
 * and sets it private again when it exists, reads it back and fails on a public
 * one, proves with the service key what the app does (write, read, signed
 * address, remove) and with the PUBLIC key that nothing opens, and every way
 * the bucket can be wrong is a failure.
 */

const BASE = "https://supabase.test";
const SERVICE = "service-key";
const ANON = "anon-key";

type Options = {
  /** The bucket already exists, as this. */
  existing?: { public: boolean; file_size_limit?: number | null };
  /** After creating it, Storage reports it as public (a wrong default, a policy). */
  reportPublic?: boolean;
  /** Anybody may upload (a stray permissive policy). */
  anonMayWrite?: boolean;
  /** Anybody may list. */
  anonMayList?: boolean;
  /** The service key may not write. */
  serviceCannotWrite?: boolean;
  /** The signed address does not open the file. */
  brokenSignedAddress?: boolean;
  /** Removing the probe is refused. */
  cannotRemove?: boolean;
};

function storageApi(options: Options = {}) {
  const buckets = new Map<
    string,
    { public: boolean; file_size_limit: number | null }
  >();
  if (options.existing) {
    buckets.set(BUCKET, {
      public: options.existing.public,
      file_size_limit: options.existing.file_size_limit ?? null,
    });
  }
  const objects = new Map<string, string>();
  const calls: { method: string; url: string; key: string | null }[] = [];

  const reply = (
    status: number,
    body: unknown = {},
  ): ReturnType<StorageFetch> =>
    Promise.resolve({
      status,
      ok: status >= 200 && status < 300,
      text: async () =>
        typeof body === "string" ? body : JSON.stringify(body),
      arrayBuffer: async () =>
        new TextEncoder().encode(typeof body === "string" ? body : "")
          .buffer as ArrayBuffer,
    });

  const fetchImpl: StorageFetch = async (url, init = {}) => {
    const method = init.method ?? "GET";
    const key = init.headers?.apikey ?? null;
    calls.push({ method, url, key });
    const path = url.slice(BASE.length);
    const isService = key === SERVICE;

    if (path === "/storage/v1/bucket" && method === "POST") {
      const body = JSON.parse(String(init.body)) as {
        id: string;
        public: boolean;
        file_size_limit: number;
      };
      if (!isService) return reply(403, "denied");
      if (buckets.has(body.id)) {
        return reply(409, { message: "The resource already exists" });
      }
      buckets.set(body.id, {
        public: options.reportPublic ? true : body.public,
        file_size_limit: body.file_size_limit,
      });
      return reply(200, { name: body.id });
    }
    const bucketMatch = /^\/storage\/v1\/bucket\/([^/]+)$/.exec(path);
    if (bucketMatch) {
      const bucket = buckets.get(decodeURIComponent(bucketMatch[1]!));
      if (!bucket) return reply(404, "not found");
      if (method === "PUT") {
        const body = JSON.parse(String(init.body)) as {
          public: boolean;
          file_size_limit: number;
        };
        buckets.set(decodeURIComponent(bucketMatch[1]!), {
          public: options.reportPublic ? true : body.public,
          file_size_limit: body.file_size_limit,
        });
        return reply(200);
      }
      return reply(200, bucket);
    }

    const listMatch = /^\/storage\/v1\/object\/list\/([^/]+)$/.exec(path);
    if (listMatch) {
      if (isService || options.anonMayList) {
        return reply(
          200,
          [...objects.keys()].map((name) => ({ name })),
        );
      }
      return reply(200, []);
    }

    const signMatch = /^\/storage\/v1\/object\/sign\/([^/]+)\/(.+)$/.exec(path);
    if (signMatch && method === "POST") {
      if (!isService) return reply(403, "denied");
      return reply(200, {
        signedURL: `/object/sign/${signMatch[1]}/${signMatch[2]}?token=t`,
      });
    }
    const signedOpen =
      /^\/storage\/v1\/object\/sign\/([^/]+)\/([^?]+)\?token=t$/.exec(path);
    if (signedOpen && method === "GET") {
      if (options.brokenSignedAddress) return reply(400, "bad token");
      const content = objects.get(decodeURIComponent(signedOpen[2]!));
      return content === undefined ? reply(404, "nope") : reply(200, content);
    }

    const authMatch =
      /^\/storage\/v1\/object\/authenticated\/([^/]+)\/(.+)$/.exec(path);
    if (authMatch) {
      if (!isService) return reply(400, "denied");
      const content = objects.get(decodeURIComponent(authMatch[2]!));
      return content === undefined ? reply(404, "nope") : reply(200, content);
    }

    const objMatch = /^\/storage\/v1\/object\/([^/]+)\/(.+)$/.exec(path);
    if (objMatch) {
      const name = decodeURIComponent(objMatch[2]!);
      if (method === "POST") {
        const allowed = isService
          ? !options.serviceCannotWrite
          : Boolean(options.anonMayWrite);
        if (!allowed) return reply(400, { statusCode: "403" });
        objects.set(name, new TextDecoder().decode(init.body as Uint8Array));
        return reply(200);
      }
      if (method === "DELETE") {
        if (!isService || options.cannotRemove) return reply(400, "denied");
        objects.delete(name);
        return reply(200);
      }
    }
    return reply(404, `unexpected ${method} ${path}`);
  };

  return { fetch: fetchImpl, buckets, objects, calls };
}

let counter = 0;
const probeId = () => `p${++counter}`;

describe("what a dry run says", () => {
  test("the target's host and the bucket, and that it is private: never a key", () => {
    const text = describePlan(`${BASE}/`).join("\n");
    expect(text).toContain("supabase.test");
    expect(text).toContain(BUCKET);
    expect(text).toContain("PRIVATE");
    expect(text).toContain("25 MiB");
    expect(text).not.toMatch(/key-|Bearer/);
  });

  test("an address that is not one is said, not thrown", () => {
    expect(describePlan("").join("\n")).toContain("not a valid address");
  });

  test("the size limit is the app's own", () => {
    expect(BUCKET_FILE_SIZE_LIMIT).toBe(MAX_MEDIA_BYTES);
  });
});

describe("making the bucket", () => {
  test("it is created private with the size limit, and read back", async () => {
    const api = storageApi();
    expect(await ensurePrivateBucket(api.fetch, BASE, SERVICE)).toEqual([]);
    expect(api.buckets.get(BUCKET)).toEqual({
      public: false,
      file_size_limit: MAX_MEDIA_BYTES,
    });
  });

  test("one that exists is set private again, not left as it was", async () => {
    const api = storageApi({ existing: { public: true } });
    expect(await ensurePrivateBucket(api.fetch, BASE, SERVICE)).toEqual([]);
    expect(api.buckets.get(BUCKET)).toEqual({
      public: false,
      file_size_limit: MAX_MEDIA_BYTES,
    });
    expect(api.calls.some((c) => c.method === "PUT")).toBe(true);
  });

  test("a bucket that Storage reports as public is a failure, whatever was asked", async () => {
    const api = storageApi({ reportPublic: true });
    const failures = await ensurePrivateBucket(api.fetch, BASE, SERVICE);
    expect(failures.join(" ")).toContain("PUBLIC");
  });

  test("a creation Storage refuses is a failure and stops there", async () => {
    const failures = await ensurePrivateBucket(
      storageApi().fetch,
      BASE,
      "not-the-service-key",
    );
    expect(failures.join(" ")).toContain("create the bucket: HTTP 403");
  });

  test("it only ever talks to the target and sends the service key to it", async () => {
    const api = storageApi();
    await ensurePrivateBucket(api.fetch, BASE, SERVICE);
    for (const call of api.calls) {
      expect(call.url.startsWith(BASE)).toBe(true);
      expect(call.key).toBe(SERVICE);
    }
  });
});

describe("what the app does with the bucket, proved with the service key", () => {
  test("write, read back, a signed address that opens it with no key, and the probe removed", async () => {
    const api = storageApi({ existing: { public: false } });
    expect(await probeServiceKey(api.fetch, BASE, SERVICE, probeId)).toEqual(
      [],
    );
    expect(api.objects.size).toBe(0);
    const signedOpen = api.calls.find((c) => c.url.includes("?token=t"));
    expect(signedOpen?.key).toBeNull();
  });

  test("a key that cannot write is a failure, and nothing else is tried", async () => {
    const api = storageApi({
      existing: { public: false },
      serviceCannotWrite: true,
    });
    const failures = await probeServiceKey(api.fetch, BASE, SERVICE, probeId);
    expect(failures.join(" ")).toContain("cannot write a file");
    expect(api.calls).toHaveLength(1);
  });

  test("a signed address that does not open the file is a failure (the dashboard shows files through one)", async () => {
    const api = storageApi({
      existing: { public: false },
      brokenSignedAddress: true,
    });
    const failures = await probeServiceKey(api.fetch, BASE, SERVICE, probeId);
    expect(failures.join(" ")).toContain("signed address does not open");
    // The probe is removed all the same.
    expect(api.objects.size).toBe(0);
  });

  test("a probe that cannot be removed is said, with where it is", async () => {
    const api = storageApi({ existing: { public: false }, cannotRemove: true });
    const failures = await probeServiceKey(api.fetch, BASE, SERVICE, probeId);
    expect(failures.join(" ")).toContain("delete it by hand");
    expect(failures.join(" ")).toContain("__bucket_probe__");
  });
});

describe("the whole run", () => {
  test("a bucket with no policy is closed to the public key: nothing found wrong", async () => {
    const api = storageApi();
    expect(
      await createAndVerify(api.fetch, BASE, SERVICE, ANON, probeId),
    ).toEqual([]);
    // Nothing is left in it.
    expect(api.objects.size).toBe(0);
  });

  test("a permissive policy added by mistake is seen: an upload with the public key that goes through is a failure, and is removed again", async () => {
    const api = storageApi({ anonMayWrite: true });
    const failures = await createAndVerify(
      api.fetch,
      BASE,
      SERVICE,
      ANON,
      probeId,
    );
    expect(failures.join(" ")).toContain(
      "upload with the anon key was ACCEPTED",
    );
    expect(api.objects.size).toBe(0);
  });

  test("a bucket that can be listed with the public key is a failure", async () => {
    const api = storageApi({ anonMayList: true });
    // There is something in it to list: the probe of the service key, mid-run, is not; this puts one.
    api.objects.set("someone/else.jpg", "x");
    const failures = await createAndVerify(
      api.fetch,
      BASE,
      SERVICE,
      ANON,
      probeId,
    );
    expect(failures.join(" ")).toContain("LISTED with the anon key");
  });

  test("a bucket that was not made is the only thing said: nothing is proved on it", async () => {
    const api = storageApi({ reportPublic: true });
    const failures = await createAndVerify(
      api.fetch,
      BASE,
      SERVICE,
      ANON,
      probeId,
    );
    expect(failures).toHaveLength(1);
    expect(api.objects.size).toBe(0);
  });

  test("the public key is only ever used to try what must be refused", async () => {
    const api = storageApi();
    await createAndVerify(api.fetch, BASE, SERVICE, ANON, probeId);
    for (const call of api.calls.filter((c) => c.key === ANON)) {
      const isList = call.url.includes("/object/list/");
      const isUpload = call.method === "POST" && !isList;
      expect(isList || isUpload).toBe(true);
    }
  });
});

describe("the command", () => {
  const script = Bun.file(new URL("./create-bucket.ts", import.meta.url));

  test("it does nothing without --apply: the dry run is decided before any request is made", async () => {
    const source = await script.text();
    const dry = source.indexOf("if (!apply)");
    const firstRequest = source.indexOf("createAndVerify(");
    expect(dry).toBeGreaterThan(-1);
    expect(dry).toBeLessThan(firstRequest);
  });

  test("it refuses Insforge, a public key that is the service key, and a missing variable", async () => {
    const source = await script.text();
    expect(source).toContain('includes("insforge")');
    expect(source).toContain("anonKey === key");
    expect(source).toContain("TARGET_SUPABASE_URL");
    // The name of the bucket is not written in it.
    expect(source).not.toContain(BUCKET);
    expect(
      await Bun.file(new URL("./create-bucket-lib.ts", import.meta.url)).text(),
    ).not.toContain(BUCKET);
  });
});
