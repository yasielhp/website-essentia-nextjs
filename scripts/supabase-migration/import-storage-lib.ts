/**
 * The storage import's logic (buckets, uploads, verification), apart from the
 * command line so tests can run it against a fake Storage API. Everything goes
 * through an injected `fetch`, so nothing here opens a socket by itself.
 *
 * Storage API shapes used (supabase/storage-api, as documented; not checked
 * against a running server, there is none to ask):
 *   POST /storage/v1/bucket                 {id, name, public}
 *   PUT  /storage/v1/bucket/{id}            {public}
 *   GET  /storage/v1/bucket/{id}
 *   POST /storage/v1/object/{bucket}/{key}  body = bytes, Content-Type, x-upsert: true
 *   GET  /storage/v1/object/authenticated/{bucket}/{key}   (service key)
 *   GET  /storage/v1/object/public/{bucket}/{key}          (no key at all)
 *   POST /storage/v1/object/list/{bucket}   {prefix, limit, offset}  -> JSON array
 *   DELETE /storage/v1/object/{bucket}/{key}                (service key; cleans a probe)
 */
import { createHash } from "node:crypto";

export interface BucketSpec {
  name: string;
  public: boolean;
}
export interface ObjectSpec {
  bucket: string;
  key: string;
  size: number;
  mimeType: string;
}
export interface Manifest {
  buckets: BucketSpec[];
  objects: ObjectSpec[];
}

const BUCKET_NAME = /^[a-z0-9][a-z0-9_-]{0,62}$/;

export function parseManifest(
  objectsJson: unknown,
  bucketsJson: unknown,
): Manifest {
  const rowsOf = (v: unknown): Record<string, unknown>[] =>
    Array.isArray(v)
      ? (v as Record<string, unknown>[])
      : Array.isArray((v as { rows?: unknown })?.rows)
        ? (v as { rows: Record<string, unknown>[] }).rows
        : [];
  const buckets = rowsOf(bucketsJson).map((r) => ({
    name: String(r.name),
    public: r.public === true,
  }));
  const objects = rowsOf(objectsJson).map((r) => ({
    bucket: String(r.bucket),
    key: String(r.key),
    size: Number(r.size),
    mimeType: String(r.mime_type ?? r.mimeType ?? "application/octet-stream"),
  }));
  return { buckets, objects };
}

/**
 * The keys the Storage API takes (storage-api's `isValidKey`, observed on a real
 * v1.35.3 on 2026-12-02: `é` came back as 400 InvalidKey): ASCII letters, digits,
 * `_` and a few signs, spaces and `/`. Accented letters, emoji and quotes other
 * than ' are refused, and an upload would fail only half way through the run.
 */
export const STORAGE_KEY =
  /^(\w|\/|!|-|\.|\*|'|\(|\)| |&|\$|@|=|;|:|\+|,|\?)+$/;

/** A key may not climb out of its bucket directory or be absolute. */
export function safeKey(key: string): boolean {
  return (
    key !== "" &&
    !key.startsWith("/") &&
    !key.includes("\\") &&
    !key.includes("\0") &&
    !key.split("/").some((part) => part === ".." || part === "." || part === "")
  );
}

export interface FileReader {
  /** Size in bytes, or null when the file is not there. */
  size(path: string): number | null;
  read(path: string): Promise<Uint8Array>;
}

export interface StoragePlan {
  manifest: Manifest;
  problems: string[];
  perBucket: { name: string; public: boolean; count: number; bytes: number }[];
}

/** Checks the manifest against the local directory: every file there with the size the manifest says. */
export function planStorage(
  manifest: Manifest,
  dir: string,
  files: FileReader,
): StoragePlan {
  const problems: string[] = [];
  const known = new Set(manifest.buckets.map((b) => b.name));
  for (const b of manifest.buckets) {
    if (!BUCKET_NAME.test(b.name))
      problems.push(`bucket name ${JSON.stringify(b.name)} is not valid`);
  }
  for (const o of manifest.objects) {
    if (!known.has(o.bucket))
      problems.push(`object in unknown bucket ${o.bucket}`);
    if (!safeKey(o.key)) {
      problems.push(`${o.bucket}: unsafe key ${JSON.stringify(o.key)}`);
      continue;
    }
    if (!STORAGE_KEY.test(o.key)) {
      problems.push(
        `${o.bucket}: the Storage API refuses the key ${JSON.stringify(o.key)} (InvalidKey: only ASCII letters, digits and _ ! - . * ' ( ) space & $ @ = ; : + , ? are allowed): rename the object, and whatever stores its address, before the cutover`,
      );
      continue;
    }
    const size = files.size(`${dir}/${o.bucket}/${o.key}`);
    if (size === null) problems.push(`missing local file ${o.bucket}/${o.key}`);
    else if (size !== o.size) {
      problems.push(
        `${o.bucket}/${o.key}: local size ${size} differs from the manifest's ${o.size}`,
      );
    }
  }
  const perBucket = manifest.buckets.map((b) => {
    const objs = manifest.objects.filter((o) => o.bucket === b.name);
    return {
      name: b.name,
      public: b.public,
      count: objs.length,
      bytes: objs.reduce((n, o) => n + o.size, 0),
    };
  });
  return { manifest, problems, perBucket };
}

export type StorageFetch = (
  url: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string | Uint8Array;
  },
) => Promise<{
  status: number;
  ok: boolean;
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
}>;

const encodeKey = (key: string) =>
  key.split("/").map(encodeURIComponent).join("/");
const sha256 = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");

export interface BucketReport {
  name: string;
  public: boolean;
  expectedCount: number;
  expectedBytes: number;
  verifiedCount: number;
  verifiedBytes: number;
}
export interface StorageReport {
  buckets: BucketReport[];
  failures: string[];
}

export async function ensureBuckets(
  fetchImpl: StorageFetch,
  base: string,
  key: string,
  buckets: BucketSpec[],
): Promise<string[]> {
  const failures: string[] = [];
  const headers = {
    apikey: key,
    Authorization: `Bearer ${key}`,
    "Content-Type": "application/json",
  };
  for (const b of buckets) {
    const res = await fetchImpl(`${base}/storage/v1/bucket`, {
      method: "POST",
      headers,
      body: JSON.stringify({ id: b.name, name: b.name, public: b.public }),
    });
    if (!res.ok) {
      const text = await res.text();
      const exists =
        res.status === 409 || /already exists|Duplicate/i.test(text);
      if (!exists) {
        failures.push(
          `create bucket ${b.name}: HTTP ${res.status} ${text.slice(0, 120)}`,
        );
        continue;
      }
      const upd = await fetchImpl(
        `${base}/storage/v1/bucket/${encodeURIComponent(b.name)}`,
        {
          method: "PUT",
          headers,
          body: JSON.stringify({ public: b.public }),
        },
      );
      if (!upd.ok) failures.push(`update bucket ${b.name}: HTTP ${upd.status}`);
    }
    const check = await fetchImpl(
      `${base}/storage/v1/bucket/${encodeURIComponent(b.name)}`,
      { headers },
    );
    const info = check.ok
      ? (JSON.parse(await check.text()) as { public?: boolean })
      : null;
    if (!info) failures.push(`bucket ${b.name} cannot be read back`);
    else if (Boolean(info.public) !== b.public) {
      failures.push(
        `bucket ${b.name} is ${info.public ? "public" : "private"}, expected ${b.public ? "public" : "private"}`,
      );
    }
  }
  return failures;
}

export async function uploadAll(
  fetchImpl: StorageFetch,
  base: string,
  key: string,
  plan: StoragePlan,
  dir: string,
  files: FileReader,
  log: (line: string) => void = () => {},
): Promise<string[]> {
  const failures: string[] = [];
  for (const o of plan.manifest.objects) {
    const bytes = await files.read(`${dir}/${o.bucket}/${o.key}`);
    const res = await fetchImpl(
      `${base}/storage/v1/object/${encodeURIComponent(o.bucket)}/${encodeKey(o.key)}`,
      {
        method: "POST",
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          "Content-Type": o.mimeType,
          "x-upsert": "true",
        },
        body: bytes,
      },
    );
    if (!res.ok)
      failures.push(
        `upload ${o.bucket}/${o.key}: HTTP ${res.status} ${(await res.text()).slice(0, 120)}`,
      );
    else log(`uploaded ${o.bucket} (${o.size} bytes)`);
  }
  return failures;
}

/**
 * Downloads every object back with the service key and compares size and
 * sha256 with the local file; public buckets must also answer without a key,
 * and private ones must NOT.
 */
export async function verifyAll(
  fetchImpl: StorageFetch,
  base: string,
  key: string,
  plan: StoragePlan,
  dir: string,
  files: FileReader,
): Promise<StorageReport> {
  const failures: string[] = [];
  const buckets: BucketReport[] = plan.perBucket.map((b) => ({
    name: b.name,
    public: b.public,
    expectedCount: b.count,
    expectedBytes: b.bytes,
    verifiedCount: 0,
    verifiedBytes: 0,
  }));
  for (const o of plan.manifest.objects) {
    const report = buckets.find((b) => b.name === o.bucket);
    if (!report) continue;
    const path = `${encodeURIComponent(o.bucket)}/${encodeKey(o.key)}`;
    const local = await files.read(`${dir}/${o.bucket}/${o.key}`);
    const auth = await fetchImpl(
      `${base}/storage/v1/object/authenticated/${path}`,
      {
        headers: { apikey: key, Authorization: `Bearer ${key}` },
      },
    );
    if (!auth.ok) {
      failures.push(
        `${o.bucket}/${o.key}: not readable with the service key (HTTP ${auth.status})`,
      );
      continue;
    }
    const got = new Uint8Array(await auth.arrayBuffer());
    if (got.length !== o.size || sha256(got) !== sha256(local)) {
      failures.push(
        `${o.bucket}/${o.key}: stored bytes differ from the local file (${got.length} vs ${o.size})`,
      );
      continue;
    }
    report.verifiedCount++;
    report.verifiedBytes += got.length;
    const anon = await fetchImpl(`${base}/storage/v1/object/public/${path}`);
    if (report.public && !anon.ok) {
      failures.push(
        `${o.bucket}/${o.key}: in a public bucket but not fetchable without a key (HTTP ${anon.status})`,
      );
    }
    if (!report.public && anon.ok) {
      failures.push(
        `${o.bucket}/${o.key}: PRIVATE bucket object is fetchable without a key`,
      );
    }
  }
  for (const b of buckets) {
    if (
      b.verifiedCount !== b.expectedCount ||
      b.verifiedBytes !== b.expectedBytes
    ) {
      failures.push(
        `bucket ${b.name}: verified ${b.verifiedCount} files / ${b.verifiedBytes} bytes, expected ${b.expectedCount} / ${b.expectedBytes}`,
      );
    }
  }
  return { buckets, failures };
}

/** A key nobody uses, so a probe never touches a real object. */
export const PROBE_PREFIX = "__rls_probe__";

/**
 * Proves, with the PUBLIC (anon) key and the Storage API itself, that the row
 * level security of storage.objects does what storage-policies.sql meant:
 *
 *  - an object of a PRIVATE bucket (consents: signed health-consent images) is
 *    not readable through /object/authenticated with the anon key as bearer;
 *  - listing a private bucket with the anon key returns nothing;
 *  - an upload with the anon key is refused in EVERY bucket of the manifest
 *    (only an account whose role in public.profiles is admin or staff may write
 *    `events`, and nothing writes the rest).
 *
 * This is the check that CAN fail. The older one (the /object/public route of a
 * private bucket) answers an error whatever the policies say, so it cannot see a
 * stray permissive policy. An upload that unexpectedly succeeds is removed again
 * with the service key before the failure is reported.
 *
 * NOT proved here (it needs a signed-in user's token): who of the signed-in
 * accounts may write `events` (an administrator and a staff account yes, a client
 * and a partner no). storage-policies.sql asserts the policy text and parity.ts
 * repeats it on the target; app/lib/storage-url.live.test.ts and the rehearsal's
 * smoke test (rehearsal-checks.ts) make the calls with real tokens against a
 * local stack. Against the real server, check it once by hand: upload an image
 * from the dashboard as an administrator.
 */
export async function verifyPrivacy(
  fetchImpl: StorageFetch,
  base: string,
  serviceKey: string,
  anonKey: string,
  plan: StoragePlan,
  newProbeId: () => string = () =>
    createHash("sha256")
      .update(String(Math.random()))
      .digest("hex")
      .slice(0, 16),
): Promise<string[]> {
  const failures: string[] = [];
  const anon = { apikey: anonKey, Authorization: `Bearer ${anonKey}` };
  const service = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` };
  for (const b of plan.perBucket) {
    if (!b.public) {
      for (const o of plan.manifest.objects.filter(
        (x) => x.bucket === b.name,
      )) {
        const res = await fetchImpl(
          `${base}/storage/v1/object/authenticated/${encodeURIComponent(b.name)}/${encodeKey(o.key)}`,
          { headers: anon },
        );
        if (res.ok) {
          failures.push(
            `${b.name}/${o.key}: a PRIVATE bucket's object is readable with the anon key (a policy of storage.objects is too open)`,
          );
        }
      }
      const list = await fetchImpl(
        `${base}/storage/v1/object/list/${encodeURIComponent(b.name)}`,
        {
          method: "POST",
          headers: { ...anon, "Content-Type": "application/json" },
          body: JSON.stringify({ prefix: "", limit: 100, offset: 0 }),
        },
      );
      if (list.ok) {
        let items: unknown;
        try {
          items = JSON.parse(await list.text());
        } catch {
          items = undefined;
        }
        if (!Array.isArray(items)) {
          failures.push(
            `${b.name}: listing with the anon key answered something that is not a list: cannot show the bucket is closed`,
          );
        } else if (items.length > 0) {
          failures.push(
            `${b.name}: a PRIVATE bucket can be LISTED with the anon key (${items.length} item(s))`,
          );
        }
      }
    }
    const probe = `${PROBE_PREFIX}/${newProbeId()}.txt`;
    const up = await fetchImpl(
      `${base}/storage/v1/object/${encodeURIComponent(b.name)}/${encodeKey(probe)}`,
      {
        method: "POST",
        headers: { ...anon, "Content-Type": "text/plain" },
        body: new TextEncoder().encode("probe"),
      },
    );
    if (up.ok) {
      failures.push(
        `${b.name}: an upload with the anon key was ACCEPTED (storage.objects lets anyone write this bucket)`,
      );
      try {
        const del = await fetchImpl(
          `${base}/storage/v1/object/${encodeURIComponent(b.name)}/${encodeKey(probe)}`,
          { method: "DELETE", headers: service },
        );
        if (!del.ok) {
          failures.push(
            `${b.name}/${probe}: the probe could not be removed (HTTP ${del.status}): delete it by hand`,
          );
        }
      } catch {
        failures.push(
          `${b.name}/${probe}: the probe could not be removed: delete it by hand`,
        );
      }
    }
  }
  return failures;
}
