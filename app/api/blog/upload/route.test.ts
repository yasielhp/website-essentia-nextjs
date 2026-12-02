import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import { NextRequest } from "next/server";
import sharp from "sharp";

/**
 * The blog image route, run for real (real `sharp`, real request parsing) with
 * the staff check and the storage replaced. It pins what goes into the public
 * `blog` bucket and what address comes back. It does not prove the bucket is
 * public, nor what the service-role key may write: there is no Storage server.
 */

const BASE = "https://api.example.test";
// Set while this file's tests run and put back after: other test files share
// this process.
let savedUrl: string | undefined;
beforeAll(() => {
  savedUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  process.env.NEXT_PUBLIC_SUPABASE_URL = BASE;
});

type Upload = {
  bucket: string;
  key: string;
  body: Blob;
  options: { upsert?: boolean; contentType?: string };
};
const uploads: Upload[] = [];
let uploadError: { message?: string } | null = null;

// A COPY of each real module's exports, taken before they are replaced: the
// namespace object itself follows the replacement, and putting it back would
// put the fake back. `mock.module` is process-wide.
const real = {
  admin: { ...(await import("@/lib/insforge-admin")) },
  guard: { ...(await import("@/lib/auth-guard")) },
};
let allowed = true;
mock.module("@/lib/insforge-admin", () => ({
  ...real.admin,
  getAdminClient: () => ({
    storage: {
      from: (bucket: string) => ({
        upload: async (key: string, body: Blob, options: Upload["options"]) => {
          uploads.push({ bucket, key, body, options });
          return { data: null, error: uploadError };
        },
      }),
    },
  }),
}));
mock.module("@/lib/auth-guard", () => ({
  ...real.guard,
  requireApiRole: async () => {
    if (!allowed)
      throw new real.guard.AuthError("Invalid or expired session", 401);
    return { userId: "u1", role: "admin" };
  },
}));
afterAll(() => {
  mock.module("@/lib/insforge-admin", () => real.admin);
  mock.module("@/lib/auth-guard", () => real.guard);
  if (savedUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  else process.env.NEXT_PUBLIC_SUPABASE_URL = savedUrl;
});

const { POST } = await import("./route");
const { publicStorageUrl } = await import("@/lib/storage-url");

const png = await sharp({
  create: { width: 40, height: 20, channels: 3, background: "#336" },
})
  .png()
  .toBuffer();

function request(file: File | null, folder?: string): NextRequest {
  const form = new FormData();
  if (file) form.append("file", file);
  if (folder !== undefined) form.append("folder", folder);
  return new NextRequest("http://localhost/api/blog/upload", {
    method: "POST",
    body: form,
  });
}
const image = (name = "Portada año nuevo #1.png", type = "image/png") =>
  new File([new Uint8Array(png)], name, { type });

beforeEach(() => {
  uploads.length = 0;
  uploadError = null;
  allowed = true;
});

describe("POST /api/blog/upload", () => {
  test("compresses to WebP, stores it in the `blog` bucket and answers the public address", async () => {
    const res = await POST(request(image(), "content"));
    expect(res.status).toBe(200);
    const { url } = (await res.json()) as { url: string };

    expect(uploads).toHaveLength(1);
    const [stored] = uploads;
    expect(stored.bucket).toBe("blog");
    expect(stored.key).toMatch(/^content\/\d+-portada-ano-nuevo-1\.webp$/);
    expect(stored.options).toEqual({
      upsert: true,
      contentType: "image/webp",
    });
    expect(stored.body.type).toBe("image/webp");
    const meta = await sharp(
      Buffer.from(await stored.body.arrayBuffer()),
    ).metadata();
    expect(meta.format).toBe("webp");

    expect(url).toBe(publicStorageUrl("blog", stored.key));
    expect(url).toBe(`${BASE}/storage/v1/object/public/blog/${stored.key}`);
  });

  test("the folder is `covers` unless it is one of the two it may be", async () => {
    await POST(request(image(), "../../etc"));
    await POST(request(image()));
    await POST(request(image(), "covers"));
    expect(uploads.map((u) => u.key.split("/")[0])).toEqual([
      "covers",
      "covers",
      "covers",
    ]);
  });

  test("only staff: with no valid session nothing is read or stored", async () => {
    allowed = false;
    const res = await POST(request(image()));
    expect(res.status).toBe(401);
    expect(uploads).toHaveLength(0);
  });

  test("no file, a file over 8 MB and a type that is not an image never reach storage", async () => {
    expect((await POST(request(null))).status).toBe(400);
    const big = new File([new Uint8Array(8 * 1024 * 1024 + 1)], "big.png", {
      type: "image/png",
    });
    expect((await POST(request(big))).status).toBe(413);
    const text = new File(["<svg/>"], "a.svg", { type: "image/svg+xml" });
    expect((await POST(request(text))).status).toBe(415);
    const broken = new File(["not an image"], "a.png", { type: "image/png" });
    expect((await POST(request(broken))).status).toBe(400);
    expect(uploads).toHaveLength(0);
  });

  test("a storage refusal is a 500 with its message and no address", async () => {
    uploadError = { message: "Bucket not found" };
    const res = await POST(request(image()));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Bucket not found" });
  });
});
