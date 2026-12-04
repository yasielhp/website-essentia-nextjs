import {
  publicStorageUrl,
  storageObjectKey,
  type PublicBucket,
} from "@/lib/storage-url";

/**
 * The two ways the dashboard's image field stores a picture, apart from the
 * component so they can be run (and tested) without a browser:
 *
 *  - `uploadPublicImage`: straight from the browser into a public bucket, with
 *    the signed-in user's token (the Storage policies of the `events` bucket
 *    decide who may write, not this code: only an account whose role in
 *    `profiles` is admin or staff, see `storage-policies.sql`; a partner's or a
 *    client's upload comes back as "new row violates row-level security policy");
 *  - `uploadViaEndpoint`: the file goes to a staff-only route that compresses
 *    it and stores it with the service key (`/api/blog/upload`).
 *
 * Neither throws for a refusal: both answer `{ ok: false, message }`, where
 * `message` is what the server said, or `null` when the screen should use its
 * own wording.
 */

/** The part of a Supabase Storage client the upload needs. */
export type UploadStorage = {
  from(bucket: string): {
    upload(
      path: string,
      body: Blob,
      options: { upsert: boolean; contentType: string },
    ): PromiseLike<{ error: { message?: string } | null }>;
  };
};

export type UploadOutcome =
  { ok: true; url: string } | { ok: false; message: string | null };

/** The extension that matches what the browser really encoded. */
function extensionFor(type: string): string {
  if (type === "image/png") return "png";
  if (type === "image/jpeg") return "jpg";
  return "webp";
}

/**
 * Stores `blob` in a public bucket under a key made from `folder` and the
 * original file's name (see `storageObjectKey`: accents folded, nothing the
 * Storage API refuses), and answers its public address.
 *
 * `upsert` stays on, as it was with Insforge: the key carries a timestamp, so
 * it only matters for two uploads in the same millisecond. It also means the
 * bucket's policy must let the signed-in user SELECT and UPDATE as well as
 * INSERT (the read is public and the update is as staff-only as the insert).
 */
export async function uploadPublicImage(
  storage: UploadStorage,
  upload: {
    bucket: PublicBucket;
    folder: string;
    fileName: string;
    blob: Blob;
    now?: number;
  },
): Promise<UploadOutcome> {
  const contentType = upload.blob.type || "image/webp";
  // The file's type travels with the Blob (a multipart part), not with the
  // `contentType` option, which supabase-js only reads for bodies that are not
  // a Blob: an untyped Blob would be stored as `application/octet-stream`.
  const body = upload.blob.type
    ? upload.blob
    : new Blob([upload.blob], { type: contentType });
  const key = storageObjectKey({
    folder: upload.folder,
    fileName: upload.fileName,
    now: upload.now ?? Date.now(),
    ext: extensionFor(contentType),
  });
  const { error } = await storage
    .from(upload.bucket)
    .upload(key, body, { upsert: true, contentType });
  if (error) return { ok: false, message: error.message ?? null };
  return { ok: true, url: publicStorageUrl(upload.bucket, key) };
}

/**
 * Sends the raw file to a route that answers `{ url }` (or `{ error }`).
 * `post` is `authFetch`: the route is guarded by `requireApiRole`, which reads
 * the token from the `Authorization` header and nowhere else.
 */
export async function uploadViaEndpoint(
  post: (input: string, init: RequestInit) => Promise<Response>,
  endpoint: string,
  file: File,
  folder: string,
): Promise<UploadOutcome> {
  const body = new FormData();
  body.append("file", file);
  body.append("folder", folder);
  const res = await post(endpoint, { method: "POST", body });
  const json = (await res.json().catch(() => null)) as {
    url?: unknown;
    error?: unknown;
  } | null;
  if (!res.ok) {
    return {
      ok: false,
      message: typeof json?.error === "string" ? json.error : null,
    };
  }
  if (typeof json?.url !== "string" || json.url === "") {
    return { ok: false, message: null };
  }
  return { ok: true, url: json.url };
}
