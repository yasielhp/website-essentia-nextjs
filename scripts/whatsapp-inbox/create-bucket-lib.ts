/**
 * The logic of `create-bucket.ts` (the private bucket of the WhatsApp inbox),
 * apart from the command line so a test can run it against a fake Storage API.
 * Everything goes through an injected `fetch`: nothing here opens a socket by
 * itself.
 *
 * The bucket's NAME is not written in this file or in the script: both take it
 * from `app/lib/whatsapp/inbox/bucket.ts`, the one place the app names it
 * (`inbox-writes.test.ts` fails if another file does).
 *
 * Storage API shapes used (the same ones `scripts/supabase-migration/` uses,
 * seen working against a real Storage 1.35 and 1.89):
 *   POST /storage/v1/bucket                      {id, name, public, file_size_limit}
 *   PUT  /storage/v1/bucket/{id}                 {public, file_size_limit}
 *   GET  /storage/v1/bucket/{id}
 *   POST /storage/v1/object/{bucket}/{key}       body = bytes, x-upsert: true
 *   POST /storage/v1/object/sign/{bucket}/{key}  {expiresIn}  -> {signedURL}
 *   GET  /storage/v1{signedURL}                  (no key at all: the token is in it)
 *   GET  /storage/v1/object/authenticated/{bucket}/{key}   (service key)
 *   DELETE /storage/v1/object/{bucket}/{key}     (service key; removes the probe)
 * Not checked against the real server of the centre: nobody has run this.
 */
import { createHash } from "node:crypto";
import { WHATSAPP_MEDIA_BUCKET } from "../../app/lib/whatsapp/inbox/bucket";
import { MAX_MEDIA_BYTES } from "../../app/lib/whatsapp/inbox/types";
import {
  verifyPrivacy,
  type StorageFetch,
  type StoragePlan,
} from "../supabase-migration/import-storage-lib";

export type { StorageFetch };

/** The biggest file the bucket takes: the app's own limit (it copies nothing bigger). */
export const BUCKET_FILE_SIZE_LIMIT = MAX_MEDIA_BYTES;

/** A key nobody uses, so a probe never touches a real object. */
export const PROBE_FOLDER = "__bucket_probe__";

const encodeKey = (key: string) =>
  key.split("/").map(encodeURIComponent).join("/");

const authHeaders = (key: string) => ({
  apikey: key,
  Authorization: `Bearer ${key}`,
});

/** What a dry run says, with no network and no key. */
export function describePlan(base: string): string[] {
  let host = "(not a valid address)";
  try {
    host = new URL(base).host;
  } catch {
    // Said below as a problem of the environment, not here.
  }
  return [
    `target: ${host}`,
    `bucket: ${WHATSAPP_MEDIA_BUCKET} (PRIVATE, no policy, ${Math.round(BUCKET_FILE_SIZE_LIMIT / 1_048_576)} MiB per file)`,
    "with --apply: create the bucket (or set it private if it exists), prove with the service key that a file can be written, read through a signed address and removed, and prove with the PUBLIC key that nothing can be read, listed or written",
  ];
}

type BucketInfo = { public?: unknown; file_size_limit?: unknown };

/** The bucket as Storage describes it, or null when the answer is not a JSON object. */
async function bucketInfo(response: {
  text(): Promise<string>;
}): Promise<BucketInfo | null> {
  try {
    const parsed: unknown = JSON.parse(await response.text());
    return typeof parsed === "object" && parsed !== null
      ? (parsed as BucketInfo)
      : null;
  } catch {
    return null;
  }
}

/**
 * Creates the bucket private, or makes sure an existing one is, and reads it
 * back. A bucket that is public (or that cannot be read back) is a failure:
 * the inbox's files are what clients sent, health matters included.
 */
export async function ensurePrivateBucket(
  fetchImpl: StorageFetch,
  base: string,
  serviceKey: string,
): Promise<string[]> {
  const failures: string[] = [];
  const headers = {
    ...authHeaders(serviceKey),
    "Content-Type": "application/json",
  };
  const name = WHATSAPP_MEDIA_BUCKET;
  const settings = { public: false, file_size_limit: BUCKET_FILE_SIZE_LIMIT };

  const created = await fetchImpl(`${base}/storage/v1/bucket`, {
    method: "POST",
    headers,
    body: JSON.stringify({ id: name, name, ...settings }),
  });
  if (!created.ok) {
    const text = await created.text();
    const exists =
      created.status === 409 || /already exists|Duplicate/i.test(text);
    if (!exists) {
      failures.push(
        `create the bucket: HTTP ${created.status} ${text.slice(0, 120)}`,
      );
      return failures;
    }
    const updated = await fetchImpl(
      `${base}/storage/v1/bucket/${encodeURIComponent(name)}`,
      { method: "PUT", headers, body: JSON.stringify(settings) },
    );
    if (!updated.ok) {
      failures.push(`update the bucket: HTTP ${updated.status}`);
    }
  }

  const check = await fetchImpl(
    `${base}/storage/v1/bucket/${encodeURIComponent(name)}`,
    { headers: authHeaders(serviceKey) },
  );
  const info = check.ok ? await bucketInfo(check) : null;
  if (!info) failures.push("the bucket cannot be read back");
  else if (info.public !== false) {
    failures.push("the bucket is PUBLIC (or does not say it is private)");
  } else if (
    info.file_size_limit !== null &&
    info.file_size_limit !== undefined &&
    info.file_size_limit !== BUCKET_FILE_SIZE_LIMIT
  ) {
    failures.push(
      `the bucket's size limit is ${String(info.file_size_limit)}, expected ${BUCKET_FILE_SIZE_LIMIT}`,
    );
  }
  return failures;
}

/**
 * What the app does with the bucket, once, with the service key: writes a
 * file, reads it back, asks for a signed address (the only way the dashboard
 * shows a file), reads the file through that address with NO key, and removes
 * it. Whatever it leaves behind on a failure is under the probe folder.
 */
export async function probeServiceKey(
  fetchImpl: StorageFetch,
  base: string,
  serviceKey: string,
  newProbeId: () => string = () =>
    createHash("sha256")
      .update(String(Math.random()))
      .digest("hex")
      .slice(0, 16),
): Promise<string[]> {
  const failures: string[] = [];
  const bucket = encodeURIComponent(WHATSAPP_MEDIA_BUCKET);
  const key = `${PROBE_FOLDER}/${newProbeId()}.txt`;
  const path = `${bucket}/${encodeKey(key)}`;
  const content = `probe ${newProbeId()}`;
  const bytes = new TextEncoder().encode(content);
  const service = authHeaders(serviceKey);

  const up = await fetchImpl(`${base}/storage/v1/object/${path}`, {
    method: "POST",
    headers: { ...service, "Content-Type": "text/plain", "x-upsert": "true" },
    body: bytes,
  });
  if (!up.ok) {
    failures.push(
      `the service key cannot write a file: HTTP ${up.status} ${(await up.text()).slice(0, 120)}`,
    );
    return failures;
  }

  try {
    const back = await fetchImpl(
      `${base}/storage/v1/object/authenticated/${path}`,
      { headers: service },
    );
    if (!back.ok) {
      failures.push(
        `the service key cannot read the file it wrote: HTTP ${back.status}`,
      );
    } else if (new TextDecoder().decode(await back.arrayBuffer()) !== content) {
      failures.push("the file read back is not the one that was written");
    }

    const signed = await fetchImpl(`${base}/storage/v1/object/sign/${path}`, {
      method: "POST",
      headers: { ...service, "Content-Type": "application/json" },
      body: JSON.stringify({ expiresIn: 60 }),
    });
    let address: string | null = null;
    if (signed.ok) {
      try {
        const body = JSON.parse(await signed.text()) as { signedURL?: unknown };
        if (typeof body.signedURL === "string" && body.signedURL !== "") {
          address = body.signedURL;
        }
      } catch {
        address = null;
      }
    }
    if (!address) {
      failures.push(
        `no signed address for the file: HTTP ${signed.status} (the dashboard shows files through one)`,
      );
    } else {
      const viaAddress = await fetchImpl(
        `${base}/storage/v1${address.startsWith("/") ? "" : "/"}${address}`,
      );
      if (!viaAddress.ok) {
        failures.push(
          `the signed address does not open the file: HTTP ${viaAddress.status}`,
        );
      } else if (
        new TextDecoder().decode(await viaAddress.arrayBuffer()) !== content
      ) {
        failures.push("the signed address opens another file");
      }
    }
  } finally {
    try {
      const del = await fetchImpl(`${base}/storage/v1/object/${path}`, {
        method: "DELETE",
        headers: service,
      });
      if (!del.ok) {
        failures.push(
          `the probe ${key} could not be removed (HTTP ${del.status}): delete it by hand`,
        );
      }
    } catch {
      failures.push(`the probe ${key} could not be removed: delete it by hand`);
    }
  }
  return failures;
}

/** The plan `verifyPrivacy` of the migration scripts wants, for this one private bucket. */
export function privatePlan(): StoragePlan {
  const bucket = { name: WHATSAPP_MEDIA_BUCKET, public: false };
  return {
    manifest: { buckets: [bucket], objects: [] },
    problems: [],
    perBucket: [{ ...bucket, count: 0, bytes: 0 }],
  };
}

/**
 * Everything `--apply` does, in order, and what it found wrong. The PUBLIC key
 * is what proves the bucket is closed: with no object in it only the upload
 * and the listing can be tried, and both must be refused (a bucket with no
 * policy answers the public key as Storage's defaults do; a policy added by
 * hand, by mistake, is what this would see).
 */
export async function createAndVerify(
  fetchImpl: StorageFetch,
  base: string,
  serviceKey: string,
  anonKey: string,
  newProbeId?: () => string,
): Promise<string[]> {
  const failures = await ensurePrivateBucket(fetchImpl, base, serviceKey);
  // Nothing to prove on a bucket that was not made.
  if (failures.length > 0) return failures;
  failures.push(
    ...(await probeServiceKey(fetchImpl, base, serviceKey, newProbeId)),
  );
  failures.push(
    ...(await verifyPrivacy(
      fetchImpl,
      base,
      serviceKey,
      anonKey,
      privatePlan(),
      newProbeId,
    )),
  );
  return failures;
}
