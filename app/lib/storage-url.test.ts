import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  PRIVATE_BUCKETS,
  PUBLIC_BUCKETS,
  PUBLIC_OBJECT_PATH,
  legacyInsforgeStorageRef,
  publicStorageUrl,
  rewriteLegacyStorageUrl,
  storageObjectKey,
  supabaseImageRemotePattern,
  type PublicBucket,
} from "@/lib/storage-url";
import { createStatelessClient } from "@/lib/supabase-client";

/**
 * Pure tests of the one module that spells a storage address. The parity test
 * runs the REAL supabase-js `getPublicUrl` (nothing is sent anywhere: it is a
 * local string) to show the two agree on every key
 * this app writes.
 */

const BASE = "https://api.example.test";

// The environment is set while this file's tests run and put back after, not
// when the file is loaded: other test files share this process.
const KEYS = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
] as const;
const saved: Partial<Record<(typeof KEYS)[number], string | undefined>> = {};
beforeAll(() => {
  for (const key of KEYS) saved[key] = process.env[key];
  process.env.NEXT_PUBLIC_SUPABASE_URL = BASE;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-for-tests";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-for-tests";
});
afterAll(() => {
  for (const key of KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

describe("publicStorageUrl", () => {
  test("is the API URL, the public-object path, the bucket and the path", () => {
    expect(publicStorageUrl("events", "races/1-a.webp", BASE)).toBe(
      "https://api.example.test/storage/v1/object/public/events/races/1-a.webp",
    );
    expect(PUBLIC_OBJECT_PATH).toBe("/storage/v1/object/public");
  });

  test("takes the API URL from NEXT_PUBLIC_SUPABASE_URL when none is given", () => {
    expect(publicStorageUrl("blog", "covers/1-a.webp")).toBe(
      `${process.env.NEXT_PUBLIC_SUPABASE_URL}${PUBLIC_OBJECT_PATH}/blog/covers/1-a.webp`,
    );
  });

  test("trims trailing slashes of the base and a leading slash of the path, and keeps a path prefix", () => {
    expect(publicStorageUrl("blog", "/covers/a.webp", `${BASE}///`)).toBe(
      `${BASE}/storage/v1/object/public/blog/covers/a.webp`,
    );
    expect(publicStorageUrl("blog", "a.webp", `${BASE}/supabase/`)).toBe(
      `${BASE}/supabase/storage/v1/object/public/blog/a.webp`,
    );
  });

  test("encodes every segment but keeps the slashes: a ? or a # cannot cut the address short", () => {
    const url = publicStorageUrl("events", "a b/c#d/e?f%g.webp", BASE);
    expect(url).toBe(
      `${BASE}/storage/v1/object/public/events/a%20b/c%23d/e%3Ff%25g.webp`,
    );
    const parsed = new URL(url);
    expect(parsed.hash).toBe("");
    expect(parsed.search).toBe("");
  });

  test("agrees with supabase-js's own getPublicUrl for every key the app writes", () => {
    const storage = createStatelessClient("service-for-tests").storage;
    for (const bucket of PUBLIC_BUCKETS) {
      for (const key of [
        "a.webp",
        "covers/1733139000000-pierna-izquierda.webp",
        "staff/0-image.png",
        "education/1-a-b-c.webp",
      ]) {
        expect(publicStorageUrl(bucket, key, BASE)).toBe(
          storage.from(bucket).getPublicUrl(key).data.publicUrl,
        );
      }
    }
  });

  test("is stricter than the library only where a key is not one this app writes", () => {
    const library = createStatelessClient("service-for-tests")
      .storage.from("events")
      .getPublicUrl("a?b.webp").data.publicUrl;
    // supabase-js leaves a `?` in the address, which a browser reads as the
    // start of a query string; ours encodes it.
    expect(library).toContain("a?b.webp");
    expect(publicStorageUrl("events", "a?b.webp", BASE)).toContain(
      "a%3Fb.webp",
    );
  });

  test("refuses the private bucket, in the types and at run time", () => {
    expect(PRIVATE_BUCKETS).toEqual(["consents"]);
    for (const bucket of PRIVATE_BUCKETS) {
      expect(() =>
        publicStorageUrl(bucket as unknown as PublicBucket, "1/a.png", BASE),
      ).toThrow("no public address");
    }
    expect(() =>
      publicStorageUrl("anything" as unknown as PublicBucket, "a.png", BASE),
    ).toThrow("no public address");
    expect((PUBLIC_BUCKETS as readonly string[]).includes("consents")).toBe(
      false,
    );
  });

  test("refuses an empty path, an empty segment and `..`", () => {
    for (const path of ["", "/", "a//b", "../a", "a/../b", "a/./b"]) {
      expect(() => publicStorageUrl("blog", path, BASE)).toThrow();
    }
  });

  test("throws a clear error when there is no API URL", () => {
    expect(() => publicStorageUrl("blog", "a.webp", "")).toThrow(
      "NEXT_PUBLIC_SUPABASE_URL",
    );
    expect(() => publicStorageUrl("blog", "a.webp", "   ")).toThrow(
      "NEXT_PUBLIC_SUPABASE_URL",
    );
  });
});

describe("storageObjectKey", () => {
  const now = 1733139000000;

  test("is folder, timestamp, name and extension", () => {
    expect(
      storageObjectKey({ folder: "races", fileName: "Start Line.JPG", now }),
    ).toBe("races/1733139000000-start-line.webp");
  });

  test("folds accents to their letters and turns symbols and emoji into one hyphen", () => {
    expect(
      storageObjectKey({
        folder: "staff",
        fileName: "corazón ñandú #2 (final) \u{1F642}.jpg",
        now,
      }),
    ).toBe("staff/1733139000000-corazon-nandu-2-final.webp");
  });

  test("only ever writes characters Supabase Storage accepts", () => {
    const hostile = [
      "../../etc/passwd.png",
      "a/b\\c.png",
      "%2e%2e%2f.png",
      "tab\tnew\nline.png",
      "日本語.png",
      "Ünïcödé–name — ok.png",
      "a".repeat(500) + ".png",
    ];
    for (const fileName of hostile) {
      const key = storageObjectKey({ folder: "covers", fileName, now });
      expect(key).toMatch(/^covers\/\d+-[a-z0-9-]+\.webp$/);
      expect(key).not.toContain("--");
    }
  });

  test("cuts a long name to 80 characters without leaving a trailing hyphen", () => {
    const key = storageObjectKey({
      folder: "covers",
      fileName: `${"a".repeat(79)} b.png`,
      now,
    });
    const name = key.replace(/^covers\/\d+-/, "").replace(/\.webp$/, "");
    expect(name.length).toBeLessThanOrEqual(80);
    expect(name.endsWith("-")).toBe(false);
  });

  test("falls back to `image` when nothing of the name is left", () => {
    for (const fileName of [
      "",
      ".png",
      "\u{1F642}\u{1F642}.png",
      "###",
      "日本語",
    ]) {
      expect(storageObjectKey({ folder: "covers", fileName, now })).toBe(
        "covers/1733139000000-image.webp",
      );
    }
  });

  test("a folder is cleaned the same way and defaults to `uploads`", () => {
    expect(
      storageObjectKey({ folder: "Staff Photos/Año", fileName: "a.png", now }),
    ).toBe("staff-photos/ano/1733139000000-a.webp");
    for (const folder of ["", "/", "../..", "\u{1F642}"]) {
      const key = storageObjectKey({ folder, fileName: "a.png", now });
      expect(key).toBe("uploads/1733139000000-a.webp");
      expect(key).not.toContain("..");
    }
    expect(storageObjectKey({ folder: "", fileName: "a.png", now })).toBe(
      "uploads/1733139000000-a.webp",
    );
  });

  test("the extension follows the caller when it is plain letters and digits", () => {
    expect(
      storageObjectKey({ folder: "a", fileName: "x.png", now, ext: "png" }),
    ).toBe("a/1733139000000-x.png");
    for (const ext of ["", ".png", "p/g", "toolongext", "PNG"]) {
      expect(storageObjectKey({ folder: "a", fileName: "x", now, ext })).toBe(
        "a/1733139000000-x.webp",
      );
    }
  });

  test("a key built here always makes a valid public address", () => {
    const key = storageObjectKey({
      folder: "events/uploads",
      fileName: "Niño con globo.heic",
      now,
    });
    expect(publicStorageUrl("events", key, BASE)).toBe(
      `${BASE}/storage/v1/object/public/events/${key}`,
    );
  });
});

describe("supabaseImageRemotePattern", () => {
  test("is the host of the API URL and only the public-object path", () => {
    expect(supabaseImageRemotePattern("https://api.example.test")).toEqual([
      {
        protocol: "https",
        hostname: "api.example.test",
        pathname: "/storage/v1/object/public/**",
      },
    ]);
  });

  test("keeps a port and an API URL's own path prefix", () => {
    expect(
      supabaseImageRemotePattern("http://localhost:54321/supabase/"),
    ).toEqual([
      {
        protocol: "http",
        hostname: "localhost",
        port: "54321",
        pathname: "/supabase/storage/v1/object/public/**",
      },
    ]);
  });

  test("is empty (the build still works) when the variable is unset, blank, not a URL or not http(s)", () => {
    for (const value of [
      undefined,
      "",
      "   ",
      "not a url",
      "ftp://api.example.test",
      "javascript:alert(1)",
    ]) {
      expect(supabaseImageRemotePattern(value)).toEqual([]);
    }
  });

  test("matches exactly the addresses publicStorageUrl writes", () => {
    for (const base of [
      "https://api.example.test",
      "https://api.example.test/",
      "http://localhost:54321",
      "https://host.example.test/prefix",
    ]) {
      const [pattern] = supabaseImageRemotePattern(base);
      const url = new URL(publicStorageUrl("events", "races/1-a.webp", base));
      expect(url.protocol).toBe(`${pattern.protocol}:`);
      expect(url.hostname).toBe(pattern.hostname);
      expect(url.port).toBe(pattern.port ?? "");
      // Next's `**` matches the rest of the path, one or more segments.
      const stem = pattern.pathname.replace(/\*\*$/, "");
      expect(url.pathname.startsWith(stem)).toBe(true);
      expect(url.pathname.length).toBeGreaterThan(stem.length);
    }
  });
});

describe("the addresses Insforge handed out", () => {
  const OLD =
    "https://abc123.us-east.insforge.app/api/storage/buckets/blog/objects/covers%2F1733139000000-a-b.webp";

  test("are read back into a bucket and a path", () => {
    expect(legacyInsforgeStorageRef(OLD)).toEqual({
      bucket: "blog",
      path: "covers/1733139000000-a-b.webp",
    });
  });

  test("are rewritten to the Supabase shape", () => {
    expect(rewriteLegacyStorageUrl(OLD, BASE)).toBe(
      `${BASE}/storage/v1/object/public/blog/covers/1733139000000-a-b.webp`,
    );
  });

  test("anything else is left alone: another host or shape, a private or unknown bucket, a broken escape", () => {
    for (const url of [
      "https://example.test/api/storage/buckets/blog/objects/a.webp",
      "https://abc.insforge.app/other/blog/a.webp",
      "https://abc.insforge.app/api/storage/buckets/blog/objects/%E0%A4%A",
      "https://abc.insforge.app/api/storage/buckets/blog/objects/",
      "not a url",
      "",
    ]) {
      expect(legacyInsforgeStorageRef(url)).toBeNull();
      expect(rewriteLegacyStorageUrl(url, BASE)).toBeNull();
    }
    expect(
      rewriteLegacyStorageUrl(
        "https://abc.insforge.app/api/storage/buckets/consents/objects/1%2Fa.png",
        BASE,
      ),
    ).toBeNull();
    expect(
      rewriteLegacyStorageUrl(
        "https://abc.insforge.app/api/storage/buckets/secret/objects/a.png",
        BASE,
      ),
    ).toBeNull();
    expect(rewriteLegacyStorageUrl(OLD, "")).toBeNull();
  });
});
