import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import {
  uploadPublicImage,
  uploadViaEndpoint,
  type UploadStorage,
} from "@/lib/storage-upload";
import { PUBLIC_OBJECT_PATH, publicStorageUrl } from "@/lib/storage-url";
import { createStatelessClient } from "@/lib/supabase-client";

/**
 * The dashboard image field's two ways of storing a picture, run without a
 * browser. The first half uses a fake storage handle; the second half runs the
 * REAL supabase-js storage client on a replaced
 * `fetch`, to show what actually leaves the client. Neither talks to a Storage
 * server: nothing here proves a bucket's policies or visibility.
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

type Upload = {
  bucket: string;
  key: string;
  body: Blob;
  options: { upsert: boolean; contentType: string };
};

function fakeStorage(
  answer: () => { error: { message?: string } | null } = () => ({
    error: null,
  }),
): { storage: UploadStorage; uploads: Upload[] } {
  const uploads: Upload[] = [];
  return {
    uploads,
    storage: {
      from: (bucket) => ({
        upload: async (key, body, options) => {
          uploads.push({ bucket, key, body, options });
          return answer();
        },
      }),
    },
  };
}

const NOW = 1733139000000;
const webp = () => new Blob(["x"], { type: "image/webp" });

describe("uploadPublicImage (fake storage)", () => {
  test("stores the picture in the bucket under a clean key and answers its public address", async () => {
    const { storage, uploads } = fakeStorage();
    const out = await uploadPublicImage(storage, {
      bucket: "events",
      folder: "races",
      fileName: "Meta línea #2 (final).JPG",
      blob: webp(),
      now: NOW,
    });
    expect(uploads).toHaveLength(1);
    expect(uploads[0].bucket).toBe("events");
    expect(uploads[0].key).toBe("races/1733139000000-meta-linea-2-final.webp");
    expect(uploads[0].options).toEqual({
      upsert: true,
      contentType: "image/webp",
    });
    expect(out).toEqual({
      ok: true,
      url: `${BASE}${PUBLIC_OBJECT_PATH}/events/races/1733139000000-meta-linea-2-final.webp`,
    });
    // The address is the helper's, not a second spelling of it.
    expect(out.ok && out.url).toBe(publicStorageUrl("events", uploads[0].key));
  });

  test("a PNG the browser fell back to is stored as a PNG, key and type", async () => {
    const { storage, uploads } = fakeStorage();
    await uploadPublicImage(storage, {
      bucket: "events",
      folder: "staff",
      fileName: "a.png",
      blob: new Blob(["x"], { type: "image/png" }),
      now: NOW,
    });
    expect(uploads[0].key).toBe("staff/1733139000000-a.png");
    expect(uploads[0].options.contentType).toBe("image/png");
  });

  test("a Blob with no type is stored as WebP, and its multipart part says so", async () => {
    const { storage, uploads } = fakeStorage();
    await uploadPublicImage(storage, {
      bucket: "events",
      folder: "staff",
      fileName: "a",
      blob: new Blob(["x"]),
      now: NOW,
    });
    expect(uploads[0].key.endsWith(".webp")).toBe(true);
    expect(uploads[0].options.contentType).toBe("image/webp");
    expect(uploads[0].body.type).toBe("image/webp");
  });

  test("a refusal is not thrown: it comes back with the server's words, or none", async () => {
    const refused = fakeStorage(() => ({
      error: { message: "new row violates row-level security policy" },
    }));
    expect(
      await uploadPublicImage(refused.storage, {
        bucket: "events",
        folder: "a",
        fileName: "a.png",
        blob: webp(),
        now: NOW,
      }),
    ).toEqual({
      ok: false,
      message: "new row violates row-level security policy",
    });

    const mute = fakeStorage(() => ({ error: {} }));
    expect(
      await uploadPublicImage(mute.storage, {
        bucket: "events",
        folder: "a",
        fileName: "a.png",
        blob: webp(),
        now: NOW,
      }),
    ).toEqual({ ok: false, message: null });
  });
});

describe("uploadPublicImage (the real supabase-js storage client, fetch replaced)", () => {
  type Call = { url: string; method: string; headers: Headers; body: unknown };
  const calls: Call[] = [];
  const realFetch = globalThis.fetch;
  let reply: () => Response = () => Response.json({ Key: "events/x" });

  beforeAll(() => {
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      calls.push({
        url: String(input instanceof Request ? input.url : input),
        method: init?.method ?? "GET",
        headers: new Headers(init?.headers),
        body: init?.body,
      });
      return reply();
    }) as unknown as typeof fetch;
  });
  afterAll(() => {
    globalThis.fetch = realFetch;
  });
  beforeEach(() => {
    calls.length = 0;
    reply = () => Response.json({ Key: "events/x" });
  });

  // A client of its own, not the shared admin wrapper: the wrapper is memoised
  // per process and a test file that replaced it must not matter here.
  const client = () => createStatelessClient("service-for-tests").storage;

  test("POSTs the file to the bucket's object path with the key it answers an address for", async () => {
    const out = await uploadPublicImage(client(), {
      bucket: "events",
      folder: "education",
      fileName: "Niño.png",
      blob: new Blob(["bytes"], { type: "image/webp" }),
      now: NOW,
    });
    expect(out.ok).toBe(true);
    expect(calls).toHaveLength(1);
    const key = "education/1733139000000-nino.webp";
    expect(calls[0].method).toBe("POST");
    expect(calls[0].url).toBe(`${BASE}/storage/v1/object/events/${key}`);
    expect(calls[0].headers.get("x-upsert")).toBe("true");
    expect(calls[0].headers.get("authorization")).toBe(
      "Bearer service-for-tests",
    );
    const form = calls[0].body as FormData;
    const part = form.get("") as Blob;
    expect(part.type).toBe("image/webp");
    expect(out.ok && out.url).toBe(
      `${BASE}/storage/v1/object/public/events/${key}`,
    );
  });

  test("a refusal from the server comes back as a message, not an exception", async () => {
    reply = () =>
      Response.json(
        {
          statusCode: "403",
          error: "Unauthorized",
          message: "new row violates row-level security policy",
        },
        { status: 400 },
      );
    const out = await uploadPublicImage(client(), {
      bucket: "events",
      folder: "a",
      fileName: "a.png",
      blob: webp(),
      now: NOW,
    });
    expect(out.ok).toBe(false);
    expect(!out.ok && out.message).toContain("row-level security");
  });
});

describe("uploadViaEndpoint", () => {
  const file = new File(["x"], "cover.png", { type: "image/png" });

  test("sends the file and the folder as multipart through the function it is given, and answers the url", async () => {
    let seen: { input: string; init: RequestInit } | null = null;
    const out = await uploadViaEndpoint(
      async (input, init) => {
        seen = { input, init };
        return Response.json({ url: "https://x.test/a.webp" });
      },
      "/api/blog/upload",
      file,
      "covers",
    );
    expect(out).toEqual({ ok: true, url: "https://x.test/a.webp" });
    const sent = seen as unknown as { input: string; init: RequestInit };
    expect(sent.input).toBe("/api/blog/upload");
    expect(sent.init.method).toBe("POST");
    const form = sent.init.body as FormData;
    expect((form.get("file") as File).name).toBe("cover.png");
    expect(form.get("folder")).toBe("covers");
  });

  test("a refusal gives the route's own words when it has them", async () => {
    const out = await uploadViaEndpoint(
      async () =>
        Response.json({ error: "File is larger than 8 MB" }, { status: 413 }),
      "/api/blog/upload",
      file,
      "covers",
    );
    expect(out).toEqual({ ok: false, message: "File is larger than 8 MB" });
  });

  test("a refusal with no JSON, and an answer with no url, leave the wording to the screen", async () => {
    for (const reply of [
      () => new Response("Bad gateway", { status: 502 }),
      () => Response.json({}, { status: 401 }),
      () => Response.json({ error: 7 }, { status: 500 }),
      () => Response.json({}),
      () => Response.json({ url: "" }),
      () => Response.json({ url: 5 }),
      () => new Response("not json"),
    ]) {
      const out = await uploadViaEndpoint(
        async () => reply(),
        "/api/blog/upload",
        file,
        "covers",
      );
      expect(out).toEqual({ ok: false, message: null });
    }
  });
});

afterAll(() => {
  for (const key of KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});
