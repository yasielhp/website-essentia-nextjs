import { createHash } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";
import type { Storage } from "@/lib/supabase-client";
import { fakeInboxDb, uuid, type Row } from "./fake-inbox-db";
import {
  afterResponse,
  matchesHash,
  scheduleMediaStorage,
  storeInboundMedia,
  storeMediaWithin,
} from "./media";
import { MAX_MEDIA_BYTES } from "./types";

/**
 * The copy of a client's file into our private bucket, run for real with
 * Meta's server, the storage and the database replaced. Nothing here reaches
 * the network: `fetch` is a fake that REFUSES any address it was not told
 * about, and the token is a made-up one.
 */

const CONVERSATION = uuid(10);
const MESSAGE = uuid(11);
const MEDIA_ID = "5551234";
const INFO_URL = `https://graph.facebook.com/v21.0/${MEDIA_ID}`;
const FILE_URL =
  "https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=5551234&ext=1&hash=secret-token";

const BYTES = new TextEncoder().encode(
  "not really a jpeg, but bytes all the same",
);
const sha = (bytes: Uint8Array, encoding: "hex" | "base64" | "base64url") =>
  createHash("sha256").update(bytes).digest(encoding);

type Reply = Response | Promise<Response>;
let routes: Record<string, (init?: RequestInit) => Reply> = {};
let requested: { url: string; auth: string | null }[] = [];
let uploads: {
  bucket: string;
  path: string;
  contentType: string | undefined;
  upsert: boolean | undefined;
  size: number;
}[] = [];
let uploadError: string | null = null;

const storage = {
  from: (bucket: string) => ({
    upload: async (
      path: string,
      body: Blob,
      options?: { contentType?: string; upsert?: boolean },
    ) => {
      uploads.push({
        bucket,
        path,
        contentType: options?.contentType,
        upsert: options?.upsert,
        size: body.size,
      });
      return uploadError
        ? { data: null, error: { message: uploadError } }
        : { data: { path }, error: null };
    },
  }),
} as unknown as Storage;

let fetchSpy: ReturnType<typeof spyOn>;
const previousToken = process.env.WHATSAPP_ACCESS_TOKEN;

beforeAll(() => {
  fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => {
    const url = typeof input === "string" ? input : String(input);
    const headers = new Headers(init?.headers);
    requested.push({ url, auth: headers.get("authorization") });
    const route = routes[url];
    if (!route) throw new Error(`the test did not expect a request to ${url}`);
    return route(init);
  }) as unknown as typeof fetch);
});

afterAll(() => {
  fetchSpy.mockRestore();
  if (previousToken === undefined) delete process.env.WHATSAPP_ACCESS_TOKEN;
  else process.env.WHATSAPP_ACCESS_TOKEN = previousToken;
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const info = (extra: Record<string, unknown> = {}) =>
  json({
    id: MEDIA_ID,
    url: FILE_URL,
    mime_type: "image/jpeg",
    sha256: sha(BYTES, "hex"),
    file_size: BYTES.byteLength,
    ...extra,
  });

const file = (bytes: Uint8Array = BYTES, headers: HeadersInit = {}) =>
  new Response(new Uint8Array(bytes), {
    status: 200,
    headers: { "content-type": "image/jpeg", ...headers },
  });

let tables: {
  whatsapp_conversations: Row[];
  whatsapp_messages: Row[];
};

function waitingMessage(
  media: Record<string, unknown> = {},
  id: string = MESSAGE,
) {
  return {
    id,
    conversation_id: CONVERSATION,
    direction: "in",
    author: "client",
    kind: "image",
    status: "received",
    media: {
      path: null,
      mime: "image/jpeg",
      size: null,
      sha256: null,
      filename: null,
      metaMediaId: MEDIA_ID,
      state: "pending",
      ...media,
    },
  } as Row;
}

const mediaOf = (id: string = MESSAGE) =>
  tables.whatsapp_messages.find((m) => m.id === id)!.media as Row;

function database(options: Parameters<typeof fakeInboxDb>[1] = {}) {
  return fakeInboxDb(tables, options).db;
}

beforeEach(() => {
  process.env.WHATSAPP_ACCESS_TOKEN = "test-token";
  requested = [];
  uploads = [];
  uploadError = null;
  routes = {
    [INFO_URL]: () => info(),
    [FILE_URL]: () => file(),
  };
  tables = {
    whatsapp_conversations: [],
    whatsapp_messages: [waitingMessage()],
  };
});

afterEach(() => {
  mockedWarn?.mockRestore();
  mockedError?.mockRestore();
});

let mockedWarn: ReturnType<typeof spyOn> | undefined;
let mockedError: ReturnType<typeof spyOn> | undefined;
function quiet() {
  mockedWarn = spyOn(console, "warn").mockImplementation(() => {});
  mockedError = spyOn(console, "error").mockImplementation(() => {});
}

describe("a file that is copied", () => {
  test("it is stored in the private bucket under the message's own key and the row says so", async () => {
    const outcome = await storeInboundMedia(database(), storage, MESSAGE);

    const path = `${CONVERSATION}/${MESSAGE}.jpg`;
    expect(outcome).toEqual({ state: "stored", path });
    expect(uploads).toEqual([
      {
        bucket: "whatsapp-media",
        path,
        contentType: "image/jpeg",
        // The key is the message's: a retry after a half-finished run must
        // overwrite itself, not collide.
        upsert: true,
        size: BYTES.byteLength,
      },
    ]);
    expect(mediaOf()).toEqual({
      path,
      mime: "image/jpeg",
      size: BYTES.byteLength,
      sha256: sha(BYTES, "hex"),
      filename: null,
      metaMediaId: MEDIA_ID,
      state: "stored",
    });
  });

  test("only Meta's hosts are asked, with the token, the address first and the file second", async () => {
    await storeInboundMedia(database(), storage, MESSAGE);
    expect(requested).toEqual([
      { url: INFO_URL, auth: "Bearer test-token" },
      { url: FILE_URL, auth: "Bearer test-token" },
    ]);
  });

  test("the webhook's own hash, in hex, base64 or base64url, is checked against the bytes", async () => {
    for (const encoding of ["hex", "base64", "base64url"] as const) {
      tables.whatsapp_messages = [
        waitingMessage({ sha256: sha(BYTES, encoding) }),
      ];
      routes[INFO_URL] = () => info({ sha256: undefined });
      const outcome = await storeInboundMedia(database(), storage, MESSAGE);
      expect(outcome.state).toBe("stored");
    }
  });

  test("the row's hash after the copy is OURS, in hex, whatever Meta said", async () => {
    tables.whatsapp_messages = [
      waitingMessage({ sha256: sha(BYTES, "base64") }),
    ];
    await storeInboundMedia(database(), storage, MESSAGE);
    expect(mediaOf().sha256).toBe(sha(BYTES, "hex"));
  });

  test("a document keeps its own name, and the stored name never comes from it", async () => {
    tables.whatsapp_messages = [
      waitingMessage({
        mime: "application/pdf",
        filename: "../../etc/analitica.pdf",
      }),
    ];
    routes[INFO_URL] = () => info({ mime_type: "application/pdf" });
    const outcome = await storeInboundMedia(database(), storage, MESSAGE);
    expect(outcome).toEqual({
      state: "stored",
      path: `${CONVERSATION}/${MESSAGE}.pdf`,
    });
    expect(mediaOf().filename).toBe("../../etc/analitica.pdf");
  });

  test("a type that is not on the closed list is kept as opaque bytes, whatever it claims and whatever the file is called", async () => {
    tables.whatsapp_messages = [
      waitingMessage({ mime: "text/html", filename: "evil.html" }),
    ];
    routes[INFO_URL] = () => info({ mime_type: "text/html" });
    routes[FILE_URL] = () => file(BYTES, { "content-type": "text/html" });
    const outcome = await storeInboundMedia(database(), storage, MESSAGE);
    expect(outcome).toEqual({
      state: "stored",
      path: `${CONVERSATION}/${MESSAGE}.bin`,
    });
    expect(uploads[0]!.contentType).toBe("application/octet-stream");
    expect(mediaOf().mime).toBe("application/octet-stream");
  });

  test("with no type from the webhook, Meta's answer decides, then the download's header", async () => {
    tables.whatsapp_messages = [waitingMessage({ mime: null })];
    routes[INFO_URL] = () => info({ mime_type: "audio/ogg; codecs=opus" });
    await storeInboundMedia(database(), storage, MESSAGE);
    expect(uploads[0]!.path).toBe(`${CONVERSATION}/${MESSAGE}.ogg`);
  });
});

describe("a file that is not copied", () => {
  test("a hash that is not the file's: nothing is stored, and the row says it failed", async () => {
    quiet();
    tables.whatsapp_messages = [
      waitingMessage({ sha256: "A".repeat(43) + "=" }),
    ];
    const outcome = await storeInboundMedia(database(), storage, MESSAGE);
    expect(outcome).toEqual({ state: "failed", reason: "hash_mismatch" });
    expect(uploads).toEqual([]);
    expect(mediaOf().state).toBe("failed");
    expect(mediaOf().path).toBeNull();
  });

  test("a hash in Meta's own answer that is not the file's fails it too", async () => {
    quiet();
    routes[INFO_URL] = () => info({ sha256: "f".repeat(64) });
    expect((await storeInboundMedia(database(), storage, MESSAGE)).state).toBe(
      "failed",
    );
    expect(uploads).toEqual([]);
  });

  test("too big by Meta's word: no download is even begun", async () => {
    routes[INFO_URL] = () => info({ file_size: MAX_MEDIA_BYTES + 1 });
    const outcome = await storeInboundMedia(database(), storage, MESSAGE);
    expect(outcome).toEqual({ state: "too_large" });
    expect(requested.map((r) => r.url)).toEqual([INFO_URL]);
    expect(mediaOf()).toMatchObject({
      state: "too_large",
      size: MAX_MEDIA_BYTES + 1,
    });
  });

  test("too big by the download's own declaration, or by what is counted while reading", async () => {
    routes[FILE_URL] = () =>
      file(BYTES, { "content-length": String(MAX_MEDIA_BYTES + 1) });
    expect(await storeInboundMedia(database(), storage, MESSAGE)).toEqual({
      state: "too_large",
    });
    expect(mediaOf().state).toBe("too_large");
    expect(uploads).toEqual([]);
  });

  test("Meta no longer has it: failed for good", async () => {
    quiet();
    routes[INFO_URL] = () => json({ error: { code: 100 } }, 404);
    expect(await storeInboundMedia(database(), storage, MESSAGE)).toEqual({
      state: "failed",
      reason: "gone",
    });
    expect(mediaOf().state).toBe("failed");
  });

  test("an address on a host that is not Meta's is never followed, and the file fails", async () => {
    quiet();
    routes[INFO_URL] = () => info({ url: "https://evil.example.test/steal" });
    const outcome = await storeInboundMedia(database(), storage, MESSAGE);
    expect(outcome.state).toBe("failed");
    expect(requested.map((r) => r.url)).toEqual([INFO_URL]);
  });

  test("a Meta that hiccups leaves it pending, to be asked again", async () => {
    routes[INFO_URL] = () => json({ error: { message: "unavailable" } }, 503);
    expect(await storeInboundMedia(database(), storage, MESSAGE)).toEqual({
      state: "pending",
      reason: "info_failed",
    });
    expect(mediaOf().state).toBe("pending");

    routes[INFO_URL] = () => info();
    routes[FILE_URL] = () => new Response("no", { status: 500 });
    expect(await storeInboundMedia(database(), storage, MESSAGE)).toEqual({
      state: "pending",
      reason: "download_failed",
    });
    expect(mediaOf().state).toBe("pending");
  });

  test("a network that throws leaves it pending", async () => {
    routes[INFO_URL] = () => {
      throw new Error("socket hang up");
    };
    expect((await storeInboundMedia(database(), storage, MESSAGE)).state).toBe(
      "pending",
    );
  });

  test("a download Meta refuses outright (404) fails it", async () => {
    quiet();
    routes[FILE_URL] = () => new Response("gone", { status: 404 });
    expect(await storeInboundMedia(database(), storage, MESSAGE)).toEqual({
      state: "failed",
      reason: "download_refused",
    });
  });

  test("with no token it waits, and asks nobody", async () => {
    delete process.env.WHATSAPP_ACCESS_TOKEN;
    expect(await storeInboundMedia(database(), storage, MESSAGE)).toEqual({
      state: "pending",
      reason: "not_configured",
    });
    expect(requested).toEqual([]);
    expect(mediaOf().state).toBe("pending");
  });

  test("a storage that refuses leaves it pending, and a later run overwrites and stores it", async () => {
    quiet();
    uploadError = "bucket not found";
    expect(await storeInboundMedia(database(), storage, MESSAGE)).toEqual({
      state: "pending",
      reason: "upload_failed",
    });
    expect(mediaOf().state).toBe("pending");

    uploadError = null;
    expect((await storeInboundMedia(database(), storage, MESSAGE)).state).toBe(
      "stored",
    );
    expect(uploads.map((u) => u.path)).toEqual([
      `${CONVERSATION}/${MESSAGE}.jpg`,
      `${CONVERSATION}/${MESSAGE}.jpg`,
    ]);
  });

  test("a row that cannot be written after the upload stays pending (the next run overwrites the file)", async () => {
    quiet();
    const db = database({
      fail: ({ kind, table }) =>
        kind === "update" && table === "whatsapp_messages",
    });
    expect(await storeInboundMedia(db, storage, MESSAGE)).toEqual({
      state: "pending",
      reason: "record_failed",
    });
    expect(mediaOf().state).toBe("pending");
  });

  test("a row that cannot be read is pending, not an error", async () => {
    quiet();
    const db = database({
      fail: ({ kind, table }) =>
        kind === "select" && table === "whatsapp_messages",
    });
    expect(await storeInboundMedia(db, storage, MESSAGE)).toEqual({
      state: "pending",
      reason: "read_failed",
    });
  });
});

describe("which messages are taken", () => {
  test("a message that is not there, or has no file, is skipped", async () => {
    expect(await storeInboundMedia(database(), storage, uuid(99))).toEqual({
      state: "skipped",
      reason: "not_found",
    });
    tables.whatsapp_messages = [
      { ...waitingMessage(), id: uuid(12), kind: "text", media: null },
    ];
    expect(await storeInboundMedia(database(), storage, uuid(12))).toEqual({
      state: "skipped",
      reason: "no_media",
    });
    tables.whatsapp_messages = [
      { ...waitingMessage(), id: uuid(13), media: { state: "weird" } },
    ];
    expect((await storeInboundMedia(database(), storage, uuid(13))).state).toBe(
      "skipped",
    );
    expect(requested).toEqual([]);
  });

  test("a file already stored, or too large, is final: nobody asks Meta again", async () => {
    for (const state of ["stored", "too_large"]) {
      tables.whatsapp_messages = [waitingMessage({ state })];
      expect(await storeInboundMedia(database(), storage, MESSAGE)).toEqual({
        state: "skipped",
        reason: "not_waiting",
      });
    }
    expect(requested).toEqual([]);
  });

  test("a failed file is retried only when somebody asks by hand", async () => {
    tables.whatsapp_messages = [waitingMessage({ state: "failed" })];
    expect((await storeInboundMedia(database(), storage, MESSAGE)).state).toBe(
      "skipped",
    );
    expect(
      (
        await storeInboundMedia(database(), storage, MESSAGE, {
          retryFailed: true,
        })
      ).state,
    ).toBe("stored");
  });

  test("a copy that somebody else finished while this one ran is not overwritten by it", async () => {
    const db = database({
      beforeUpdate: () => {
        mediaOf().state = "stored";
        mediaOf().path = "somebody/else.jpg";
      },
    });
    const outcome = await storeInboundMedia(db, storage, MESSAGE);
    expect(outcome.state).toBe("stored");
    expect(mediaOf().path).toBe("somebody/else.jpg");
  });
});

describe("several files, one run", () => {
  test("they are copied one after another, and the ones the time does not reach stay pending", async () => {
    quiet();
    const second = uuid(14);
    tables.whatsapp_messages = [waitingMessage(), waitingMessage({}, second)];
    let clock = 0;
    const done = await storeMediaWithin(
      database(),
      storage,
      [MESSAGE, second],
      {
        budgetMs: 1_000,
        // Each look at the clock is 600 ms later: the second file finds the
        // budget spent.
        now: () => (clock += 600),
      },
    );
    expect(done.map((d) => [d.messageId, d.outcome.state])).toEqual([
      [MESSAGE, "stored"],
    ]);
    expect(mediaOf(second).state).toBe("pending");
  });

  test("one file that fails does not stop the next", async () => {
    quiet();
    const second = uuid(14);
    tables.whatsapp_messages = [
      waitingMessage({ metaMediaId: "bad" }),
      waitingMessage({}, second),
    ];
    routes["https://graph.facebook.com/v21.0/bad"] = () =>
      json({ error: { message: "unavailable" } }, 503);
    const done = await storeMediaWithin(database(), storage, [MESSAGE, second]);
    expect(done.map((d) => d.outcome.state)).toEqual(["pending", "stored"]);
  });
});

describe("after the answer", () => {
  test("outside a request the work runs to its end, and a failure is logged, never thrown", async () => {
    quiet();
    let ran = false;
    await afterResponse(async () => {
      ran = true;
    });
    expect(ran).toBe(true);
    await afterResponse(async () => {
      throw new Error("kaboom");
    });
    expect(mockedError).toHaveBeenCalled();
  });

  test("scheduling nothing does nothing", async () => {
    await scheduleMediaStorage(database(), storage, []);
    expect(requested).toEqual([]);
  });

  test("scheduling a file copies it", async () => {
    await scheduleMediaStorage(database(), storage, [MESSAGE]);
    expect(mediaOf().state).toBe("stored");
  });
});

describe("matching a hash", () => {
  test("hex in either case, base64 with or without padding, base64url", () => {
    const bytes = new TextEncoder().encode("x");
    expect(matchesHash(bytes, sha(bytes, "hex"))).toBe(true);
    expect(matchesHash(bytes, sha(bytes, "hex").toUpperCase())).toBe(true);
    expect(matchesHash(bytes, sha(bytes, "base64"))).toBe(true);
    expect(matchesHash(bytes, sha(bytes, "base64").replace(/=+$/, ""))).toBe(
      true,
    );
    expect(matchesHash(bytes, sha(bytes, "base64url"))).toBe(true);
  });

  test("anything else is a mismatch", () => {
    const bytes = new TextEncoder().encode("x");
    expect(matchesHash(bytes, "0".repeat(64))).toBe(false);
    expect(matchesHash(bytes, "")).toBe(false);
    expect(matchesHash(new TextEncoder().encode("y"), sha(bytes, "hex"))).toBe(
      false,
    );
  });
});
