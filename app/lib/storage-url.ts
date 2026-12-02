/**
 * Where a file lives in Supabase Storage, and how its address is written.
 *
 * Pure and self-contained on purpose: `next.config.ts` imports it by a
 * relative path, before the `@/` alias exists, so nothing here imports another
 * module of the app and nothing throws just because an environment variable is
 * missing (the base URL is a parameter; only the default of the two builders
 * reads the environment, and only when they are called).
 *
 * This is the ONE place that spells a public address. Every caller that shows
 * or stores one (the dashboard's image upload, the blog's upload route) goes
 * through `publicStorageUrl`, and `supabaseImageRemotePattern` is derived from
 * the very same prefix, so what Next's image optimizer is allowed to fetch
 * can never drift from what the site hands out.
 *
 * A PRIVATE bucket has no public address at all. `consents` holds signed
 * health-data consents: it is read only on the server with the service-role
 * key (`app/actions/consent.ts`) and handed over inline, so `publicStorageUrl`
 * refuses it, in the types and again at run time.
 */

/**
 * Buckets whose objects anybody may read through a public address. A fourth
 * bucket, `campaigns`, exists but nothing stores into it and its visibility is
 * not decided: it joins this list when it is.
 */
export const PUBLIC_BUCKETS = ["blog", "events"] as const;
export type PublicBucket = (typeof PUBLIC_BUCKETS)[number];

/** Buckets that never have a public address. */
export const PRIVATE_BUCKETS = ["consents"] as const;
export type PrivateBucket = (typeof PRIVATE_BUCKETS)[number];

/** Where Supabase Storage serves the objects of a public bucket, under the API URL. */
export const PUBLIC_OBJECT_PATH = "/storage/v1/object/public";

function isPublicBucket(value: string): value is PublicBucket {
  return (PUBLIC_BUCKETS as readonly string[]).includes(value);
}

/** The API URL without its trailing slashes; throws when there is none. */
function baseOf(baseUrl: string | undefined): string {
  const trimmed = (baseUrl ?? "").trim().replace(/\/+$/, "");
  if (!trimmed) {
    throw new Error(
      "Missing required environment variable: NEXT_PUBLIC_SUPABASE_URL. See env.example.",
    );
  }
  return trimmed;
}

/**
 * The public address of an object: `<API URL>/storage/v1/object/public/<bucket>/<path>`.
 *
 * Every segment of the path is percent-encoded and the slashes between them
 * are kept, so a `?` or a `#` in a name cannot cut the address short. For the
 * keys `storageObjectKey` writes (letters, digits and hyphens) this is
 * identical to `getPublicUrl` of supabase-js, which encodes the path less
 * strictly and is not used for addresses (see the test).
 *
 * Throws for a bucket that is not public, an empty path, or a path with an
 * empty or `..` segment: a caller builds an address from a key it made itself,
 * so any of those is a bug and must not turn into a link.
 */
export function publicStorageUrl(
  bucket: PublicBucket,
  path: string,
  baseUrl: string | undefined = process.env.NEXT_PUBLIC_SUPABASE_URL,
): string {
  if (!isPublicBucket(bucket)) {
    throw new Error(`The "${String(bucket)}" bucket has no public address.`);
  }
  const segments = path.replace(/^\/+/, "").split("/");
  if (segments.some((s) => s === "" || s === "." || s === "..")) {
    throw new Error("A storage path must not be empty or contain `..`.");
  }
  const encoded = segments.map((s) => encodeURIComponent(s)).join("/");
  return `${baseOf(baseUrl)}${PUBLIC_OBJECT_PATH}/${bucket}/${encoded}`;
}

/** Lower-case ASCII letters, digits and single hyphens; accents are folded, not lost. */
function slug(input: string, max: number): string {
  return input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max)
    .replace(/-+$/, "");
}

/**
 * The key an uploaded image is stored under: `<folder>/<now>-<name>.<ext>`.
 *
 * Supabase Storage refuses keys with characters outside a small ASCII set
 * (no accents, no `#`, no `%`), and Insforge did not: a file called
 * "corazón ñandú #2.jpg" went in unchanged before and would be rejected now.
 * So the name is reduced to lower-case letters, digits and hyphens (an accent
 * is folded to its letter, an emoji or a symbol becomes a hyphen), cut to 80
 * characters, and replaced by `image` when nothing is left. The timestamp
 * keeps two uploads of one name apart.
 */
export function storageObjectKey(parts: {
  folder: string;
  fileName: string;
  now: number;
  /** Without the dot; letters and digits only, else `webp`. */
  ext?: string;
}): string {
  const folder =
    parts.folder
      .split("/")
      .map((segment) => slug(segment, 40))
      .filter(Boolean)
      .join("/") || "uploads";
  const name = slug(parts.fileName.replace(/\.[^.]*$/, ""), 80) || "image";
  const ext = /^[a-z0-9]{1,5}$/.test(parts.ext ?? "") ? parts.ext! : "webp";
  const stamp = Number.isFinite(parts.now)
    ? Math.trunc(Math.abs(parts.now))
    : 0;
  return `${folder}/${stamp}-${name}.${ext}`;
}

/** One entry of Next's `images.remotePatterns`, the part of its shape used here. */
export type ImageRemotePattern = {
  protocol: "http" | "https";
  hostname: string;
  port?: string;
  pathname: string;
};

/**
 * What `next.config.ts` hands to `images.remotePatterns` for the Supabase API:
 * its protocol, host and port, and only the public-object path under it (the
 * API URL's own path prefix, if it has one, comes first). Next's image
 * optimizer then fetches nothing else from that server.
 *
 * Empty when the variable is unset or is not an http(s) URL, so a build
 * without it still works: Next then refuses an image from that host when it
 * is asked for one, as for any host that is not listed, instead of the build
 * failing.
 */

export function supabaseImageRemotePattern(
  apiUrl: string | undefined,
): ImageRemotePattern[] {
  if (!apiUrl) return [];
  let parsed: URL;
  try {
    parsed = new URL(apiUrl.trim());
  } catch {
    return [];
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return [];
  if (!parsed.hostname) return [];
  const prefix = parsed.pathname.replace(/\/+$/, "");
  return [
    {
      protocol: parsed.protocol === "https:" ? "https" : "http",
      hostname: parsed.hostname,
      ...(parsed.port ? { port: parsed.port } : {}),
      pathname: `${prefix}${PUBLIC_OBJECT_PATH}/**`,
    },
  ];
}

/**
 * An address Insforge handed out, `<API URL>/api/storage/buckets/<bucket>/objects/<encoded path>`
 * (its `getPublicUrl`), read back into its bucket and path. Only for the
 * one-off rewrite of the two `blog_posts` rows that still hold one at the
 * cutover; `null` for anything else (another host, another shape, a broken
 * escape), so nothing foreign is ever rewritten.
 */
export function legacyInsforgeStorageRef(
  url: string,
): { bucket: string; path: string } | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (!parsed.hostname.endsWith(".insforge.app")) return null;
  const match = parsed.pathname.match(
    /^\/api\/storage\/buckets\/([^/]+)\/objects\/(.+)$/,
  );
  if (!match) return null;
  try {
    const bucket = decodeURIComponent(match[1]);
    const path = decodeURIComponent(match[2]);
    return bucket && path ? { bucket, path } : null;
  } catch {
    return null;
  }
}

/** The new address of a file that Insforge used to serve, or `null` to leave it alone. */
export function rewriteLegacyStorageUrl(
  url: string,
  baseUrl: string,
): string | null {
  const ref = legacyInsforgeStorageRef(url);
  if (!ref || !isPublicBucket(ref.bucket)) return null;
  try {
    return publicStorageUrl(ref.bucket, ref.path, baseUrl);
  } catch {
    return null;
  }
}
