import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  ensureBuckets,
  parseManifest,
  planStorage,
  safeKey,
  STORAGE_KEY,
  uploadAll,
  verifyAll,
  verifyPrivacy,
  type FileReader,
  type StorageFetch,
} from "./import-storage-lib";

const FACTS =
  "/private/tmp/claude-501/-Users-yasielhp-DEV-website-essentia-nextjs/a45c2a1d-e644-4112-95bd-45dabf1945bb/scratchpad/supabase";
const read = (f: string) => {
  try {
    return JSON.parse(readFileSync(`${FACTS}/${f}`, "utf8"));
  } catch {
    return null;
  }
};

/** The real manifest if the lead's facts are there, else a small one of the same shape. */
const objectsJson = read("objects.json") ?? {
  rows: [
    {
      bucket: "blog",
      key: "covers/a b.webp",
      size: 5,
      mime_type: "image/webp",
    },
    { bucket: "consents", key: "u-1/1.png", size: 3, mime_type: "image/png" },
    { bucket: "events", key: "races/x.webp", size: 4, mime_type: "image/webp" },
  ],
};
const bucketsJson = read("buckets.json") ?? {
  rows: [
    { name: "blog", public: true },
    { name: "campaigns", public: true },
    { name: "consents", public: false },
    { name: "events", public: true },
  ],
};
const manifest = parseManifest(objectsJson, bucketsJson);

/** Local files: deterministic bytes of the manifest's size. */
const bytesOf = (bucket: string, key: string, size: number) =>
  Uint8Array.from(
    { length: size },
    (_, i) => (bucket.length * 31 + key.length * 7 + i) % 251,
  );
const local = new Map(
  manifest.objects.map((o) => [
    `/dir/${o.bucket}/${o.key}`,
    bytesOf(o.bucket, o.key, o.size),
  ]),
);
const files: FileReader = {
  size: (p) => local.get(p)?.length ?? null,
  read: async (p) => local.get(p) as Uint8Array,
};

/** A fake Storage API with the public/private rule. */
function fakeStorage(
  opts: {
    corrupt?: string;
    refuseBucket?: string;
    /** a stray permissive policy: the anon key can read (and list) this bucket */
    anonReads?: string;
    /** a stray permissive policy: the anon key can write this bucket */
    anonWrites?: string;
    /** the list endpoint answers 200 with something that is not a list */
    listGarbage?: boolean;
    /** the cleanup DELETE with the service key is refused */
    refuseDelete?: boolean;
  } = {},
) {
  const buckets = new Map<string, boolean>();
  const objects = new Map<string, { bytes: Uint8Array; type: string }>();
  const calls: {
    method: string;
    url: string;
    headers: Record<string, string>;
  }[] = [];
  const fetchImpl: StorageFetch = async (url, init) => {
    const method = init?.method ?? "GET";
    const headers = init?.headers ?? {};
    calls.push({ method, url, headers });
    const path = url.replace("https://s.example.test/storage/v1", "");
    const res = (status: number, body: string | Uint8Array = "") => ({
      status,
      ok: status >= 200 && status < 300,
      text: async () => (typeof body === "string" ? body : ""),
      arrayBuffer: async () =>
        (typeof body === "string"
          ? new TextEncoder().encode(body)
          : body
        ).slice().buffer as ArrayBuffer,
    });
    if (path === "/bucket" && method === "POST") {
      const b = JSON.parse(init?.body as string) as {
        id: string;
        public: boolean;
      };
      if (b.id === opts.refuseBucket) return res(500, "boom");
      if (buckets.has(b.id))
        return res(
          409,
          '{"error":"Duplicate","message":"The resource already exists"}',
        );
      buckets.set(b.id, b.public);
      return res(200, "{}");
    }
    if (path.startsWith("/bucket/") && method === "PUT") {
      buckets.set(
        decodeURIComponent(path.slice(8)),
        JSON.parse(init?.body as string).public,
      );
      return res(200, "{}");
    }
    if (path.startsWith("/bucket/")) {
      const id = decodeURIComponent(path.slice(8));
      return buckets.has(id)
        ? res(200, JSON.stringify({ id, public: buckets.get(id) }))
        : res(404);
    }
    const asAnon = headers.Authorization === "Bearer ANON";
    if (path.startsWith("/object/authenticated/") && asAnon) {
      const rest = path.slice("/object/authenticated/".length);
      const bucket = decodeURIComponent(rest.split("/")[0]);
      const o = objects.get(rest);
      return o && opts.anonReads === bucket ? res(200, o.bytes) : res(400);
    }
    if (path.startsWith("/object/list/") && method === "POST") {
      const bucket = decodeURIComponent(path.slice("/object/list/".length));
      if (opts.listGarbage) return res(200, "<html>nope</html>");
      const names = [...objects.keys()]
        .filter((k) => k.startsWith(`${bucket}/`))
        .map((k) => ({ name: k.slice(bucket.length + 1) }));
      return res(
        200,
        JSON.stringify(opts.anonReads === bucket || !asAnon ? names : []),
      );
    }
    if (path.startsWith("/object/") && method === "DELETE") {
      if (opts.refuseDelete || asAnon) return res(403);
      objects.delete(path.slice("/object/".length));
      return res(200, "{}");
    }
    if (path.startsWith("/object/authenticated/")) {
      if (headers.Authorization !== "Bearer KEY") return res(401);
      const o = objects.get(path.slice("/object/authenticated/".length));
      return o ? res(200, o.bytes) : res(404);
    }
    if (path.startsWith("/object/public/")) {
      const rest = path.slice("/object/public/".length);
      const bucket = decodeURIComponent(rest.split("/")[0]);
      const o = objects.get(rest);
      return o && buckets.get(bucket) ? res(200, o.bytes) : res(400);
    }
    if (path.startsWith("/object/") && method === "POST") {
      const rest = path.slice("/object/".length);
      if (asAnon && opts.anonWrites !== decodeURIComponent(rest.split("/")[0]))
        return res(
          403,
          '{"message":"new row violates row-level security policy"}',
        );
      let bytes = init?.body as Uint8Array;
      if (opts.corrupt && rest.includes(opts.corrupt))
        bytes = bytes.slice(0, Math.max(0, bytes.length - 1));
      objects.set(rest, { bytes, type: headers["Content-Type"] });
      return res(200, "{}");
    }
    return res(404);
  };
  return { fetchImpl, buckets, objects, calls };
}

const BASE = "https://s.example.test";

describe("parseManifest / planStorage", () => {
  test("reads the lead's files and counts per bucket", () => {
    const plan = planStorage(manifest, "/dir", files);
    expect(plan.problems).toEqual([]);
    expect(plan.perBucket.map((b) => b.name).sort()).toEqual([
      "blog",
      "campaigns",
      "consents",
      "events",
    ]);
    expect(plan.perBucket.find((b) => b.name === "consents")?.public).toBe(
      false,
    );
    expect(plan.perBucket.reduce((n, b) => n + b.count, 0)).toBe(
      manifest.objects.length,
    );
  });

  test("a missing file, a wrong size, an unknown bucket and an unsafe key are problems", () => {
    const bad = {
      buckets: [
        { name: "blog", public: true },
        { name: "Bad Name", public: true },
      ],
      objects: [
        { bucket: "blog", key: "ok.webp", size: 3, mimeType: "image/webp" },
        { bucket: "blog", key: "../escape", size: 1, mimeType: "x" },
        { bucket: "blog", key: "gone.webp", size: 1, mimeType: "x" },
        { bucket: "nope", key: "a", size: 1, mimeType: "x" },
      ],
    };
    const f: FileReader = {
      size: (p) => (p === "/d/blog/ok.webp" ? 9 : null),
      read: async () => new Uint8Array(),
    };
    const text = planStorage(bad, "/d", f).problems.join("\n");
    expect(text).toContain("not valid");
    expect(text).toContain("local size 9 differs");
    expect(text).toContain("unsafe key");
    expect(text).toContain("missing local file blog/gone.webp");
    expect(text).toContain("unknown bucket nope");
  });

  test("a key the Storage API would refuse (InvalidKey: an accent) is a problem of the dry run, not a failure half way through the upload", () => {
    const m = {
      buckets: [{ name: "events", public: true }],
      objects: [
        {
          bucket: "events",
          key: "races/ok name (1) +x.webp",
          size: 1,
          mimeType: "x",
        },
        { bucket: "events", key: "races/weird é.webp", size: 1, mimeType: "x" },
        {
          bucket: "events",
          key: "races/emoji-😀.webp",
          size: 1,
          mimeType: "x",
        },
        { bucket: "events", key: 'races/quote".webp', size: 1, mimeType: "x" },
      ],
    };
    const f: FileReader = { size: () => 1, read: async () => new Uint8Array() };
    const problems = planStorage(m, "/d", f).problems;
    expect(problems).toHaveLength(3);
    expect(problems.join("\n")).toContain("InvalidKey");
    expect(problems.join("\n")).not.toContain("ok name");
    // the allowed set, as storage-api's isValidKey has it
    for (const k of ["a/b-c_d.e", "x y", "(1)", "a&b$c@d=e;f:g+h,i?j!k*'l"])
      expect(STORAGE_KEY.test(k)).toBe(true);
    for (const k of ["é", "ñ", "日本", "a\\b", "a#b", "a%b", 'a"b', ""])
      expect(STORAGE_KEY.test(k)).toBe(false);
  });

  test("safeKey", () => {
    expect(safeKey("covers/a.webp")).toBe(true);
    for (const k of ["", "/a", "a/../b", "a//b", "a\\b", "./a"])
      expect(safeKey(k)).toBe(false);
  });
});

describe("import against a fake Storage API", () => {
  const plan = planStorage(manifest, "/dir", files);

  test("creates the buckets with their public flag, uploads with the manifest's content type, verifies each", async () => {
    const s = fakeStorage();
    expect(
      await ensureBuckets(s.fetchImpl, BASE, "KEY", manifest.buckets),
    ).toEqual([]);
    expect(s.buckets.get("consents")).toBe(false);
    expect(s.buckets.get("events")).toBe(true);
    expect(
      await uploadAll(s.fetchImpl, BASE, "KEY", plan, "/dir", files),
    ).toEqual([]);
    expect(s.objects.size).toBe(manifest.objects.length);
    const first = manifest.objects[0];
    expect(
      s.objects.get(
        `${first.bucket}/${first.key.split("/").map(encodeURIComponent).join("/")}`,
      )?.type,
    ).toBe(first.mimeType);
    const upload = s.calls.find(
      (c) => c.method === "POST" && c.url.includes("/object/"),
    );
    expect(upload?.headers["x-upsert"]).toBe("true");
    expect(upload?.headers.Authorization).toBe("Bearer KEY");

    const report = await verifyAll(
      s.fetchImpl,
      BASE,
      "KEY",
      plan,
      "/dir",
      files,
    );
    expect(report.failures).toEqual([]);
    for (const b of report.buckets) {
      expect(b.verifiedCount).toBe(b.expectedCount);
      expect(b.verifiedBytes).toBe(b.expectedBytes);
    }
  });

  test("an existing bucket with the wrong flag is corrected, and a second run is harmless", async () => {
    const s = fakeStorage();
    s.buckets.set("consents", true);
    expect(
      await ensureBuckets(s.fetchImpl, BASE, "KEY", manifest.buckets),
    ).toEqual([]);
    expect(s.buckets.get("consents")).toBe(false);
    expect(
      await ensureBuckets(s.fetchImpl, BASE, "KEY", manifest.buckets),
    ).toEqual([]);
  });

  test("a private bucket fetchable without a key, and a corrupted upload, are caught", async () => {
    const s = fakeStorage({ corrupt: manifest.objects[0].key.split("/")[0] });
    await ensureBuckets(s.fetchImpl, BASE, "KEY", manifest.buckets);
    await uploadAll(s.fetchImpl, BASE, "KEY", plan, "/dir", files);
    const damaged = await verifyAll(
      s.fetchImpl,
      BASE,
      "KEY",
      plan,
      "/dir",
      files,
    );
    expect(damaged.failures.join("\n")).toMatch(/differ|verified/);

    const t = fakeStorage();
    await ensureBuckets(t.fetchImpl, BASE, "KEY", manifest.buckets);
    await uploadAll(t.fetchImpl, BASE, "KEY", plan, "/dir", files);
    t.buckets.set("consents", true); // opened by mistake
    const leaky = await verifyAll(
      t.fetchImpl,
      BASE,
      "KEY",
      plan,
      "/dir",
      files,
    );
    if (manifest.objects.some((o) => o.bucket === "consents")) {
      expect(leaky.failures.join("\n")).toContain(
        "PRIVATE bucket object is fetchable without a key",
      );
    }
  });

  test("a bucket the API refuses is reported, not skipped", async () => {
    const s = fakeStorage({ refuseBucket: "events" });
    const failures = await ensureBuckets(
      s.fetchImpl,
      BASE,
      "KEY",
      manifest.buckets,
    );
    expect(failures.join()).toContain("create bucket events");
  });

  test("a missing upload shows up in the per-bucket count", async () => {
    const s = fakeStorage();
    await ensureBuckets(s.fetchImpl, BASE, "KEY", manifest.buckets);
    await uploadAll(s.fetchImpl, BASE, "KEY", plan, "/dir", files);
    s.objects.clear();
    const report = await verifyAll(
      s.fetchImpl,
      BASE,
      "KEY",
      plan,
      "/dir",
      files,
    );
    expect(report.failures.some((f) => f.startsWith("bucket "))).toBe(true);
  });
});

describe("the private bucket is proved closed with the anon key (the check that can fail)", () => {
  const plan = planStorage(manifest, "/dir", files);
  const hasConsents = manifest.objects.some((o) => o.bucket === "consents");

  async function loaded(opts: Parameters<typeof fakeStorage>[0] = {}) {
    const s = fakeStorage(opts);
    await ensureBuckets(s.fetchImpl, BASE, "KEY", manifest.buckets);
    await uploadAll(s.fetchImpl, BASE, "KEY", plan, "/dir", files);
    return s;
  }
  const probe = (s: ReturnType<typeof fakeStorage>) =>
    verifyPrivacy(s.fetchImpl, BASE, "KEY", "ANON", plan, () => "p1");

  test("a correctly closed target passes, with the anon key as bearer and no leftover probe", async () => {
    const s = await loaded();
    expect(await probe(s)).toEqual([]);
    const anonCalls = s.calls.filter(
      (c) => c.headers.Authorization === "Bearer ANON",
    );
    expect(anonCalls.length).toBeGreaterThan(0);
    // one refused upload per bucket, nothing stored under the probe prefix
    expect(
      anonCalls.filter((c) => c.method === "POST" && !c.url.includes("/list/"))
        .length,
    ).toBe(manifest.buckets.length);
    expect([...s.objects.keys()].some((k) => k.includes("__rls_probe__"))).toBe(
      false,
    );
  });

  test("a stray permissive policy that lets anon READ the private bucket fails the check", async () => {
    if (!hasConsents) return;
    const s = await loaded({ anonReads: "consents" });
    const failures = await probe(s);
    expect(failures.join("\n")).toContain(
      "PRIVATE bucket's object is readable",
    );
    expect(failures.join("\n")).toContain("can be LISTED with the anon key");
    // while the OLD check could not see it: the public route stays closed for a private bucket
    const old = await verifyAll(s.fetchImpl, BASE, "KEY", plan, "/dir", files);
    expect(old.failures).toEqual([]);
  });

  test("a stray policy that lets anon WRITE a bucket fails the check, and the probe is removed", async () => {
    const s = await loaded({ anonWrites: "events" });
    const failures = await probe(s);
    expect(failures.join("\n")).toContain(
      "events: an upload with the anon key was ACCEPTED",
    );
    expect([...s.objects.keys()].some((k) => k.includes("__rls_probe__"))).toBe(
      false,
    );
    expect(
      s.calls.some(
        (c) =>
          c.method === "DELETE" && c.headers.Authorization === "Bearer KEY",
      ),
    ).toBe(true);
  });

  test("a probe that cannot be removed is said, so a person deletes it", async () => {
    const s = await loaded({ anonWrites: "events", refuseDelete: true });
    expect((await probe(s)).join("\n")).toContain("could not be removed");
  });

  test("a list answer that is not a list cannot show the bucket is closed", async () => {
    if (!hasConsents) return;
    const s = await loaded({ listGarbage: true });
    expect((await probe(s)).join("\n")).toContain("not a list");
  });
});
