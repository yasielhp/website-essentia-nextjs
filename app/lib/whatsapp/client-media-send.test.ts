import { afterEach, describe, expect, test } from "bun:test";
import {
  MEDIA_CAPTION_MAX,
  WINDOW_CLOSED_CODE,
  buildMediaBody,
  sendMediaMessage,
  uploadMedia,
} from "@/lib/whatsapp/client";

/**
 * A photo or an audio from the inbox to Meta: the upload (which sends nothing
 * to anybody) and the message that names it. Every request goes to a fake
 * `fetch`; a test that could reach the network fails instead.
 */

const ENV_KEYS = [
  "WHATSAPP_ACCESS_TOKEN",
  "WHATSAPP_PHONE_NUMBER_ID",
  "WHATSAPP_API_VERSION",
] as const;
type Env = Partial<Record<(typeof ENV_KEYS)[number], string>>;
const CONFIGURED: Env = {
  WHATSAPP_ACCESS_TOKEN: "secret-token",
  WHATSAPP_PHONE_NUMBER_ID: "111",
};

async function withEnv<T>(env: Env, fn: () => Promise<T> | T): Promise<T> {
  const saved: Record<string, string | undefined> = {};
  for (const key of ENV_KEYS) {
    saved[key] = process.env[key];
    const value = env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return await fn();
  } finally {
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
}

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

type Call = { url: string; init: RequestInit };
function mockFetch(answers: (Response | Error)[]): Call[] {
  const calls: Call[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), init });
    const next = answers.shift();
    if (!next) throw new Error("unexpected extra request");
    if (next instanceof Error) throw next;
    return next;
  }) as unknown as typeof fetch;
  return calls;
}
function forbidFetch(): Call[] {
  const calls: Call[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), init });
    throw new Error("the network must not be reached");
  }) as unknown as typeof fetch;
  return calls;
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });
const headers = (call: Call | undefined) =>
  (call?.init.headers ?? {}) as Record<string, string>;

const FILE = {
  bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]),
  mime: "image/jpeg",
  filename: "foto.jpg",
};

describe("buildMediaBody", () => {
  test("a photo names its file, with its words when it has some", () => {
    expect(
      buildMediaBody({
        to: "+34600112233",
        kind: "image",
        mediaId: "777",
        caption: " Así queda. ",
      }),
    ).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "+34600112233",
      type: "image",
      image: { id: "777", caption: "Así queda." },
    });
    expect(
      buildMediaBody({ to: "+34600112233", kind: "image", mediaId: "777" }),
    ).toMatchObject({ image: { id: "777" } });
    expect(
      "caption" in
        (
          buildMediaBody({
            to: "+34600112233",
            kind: "image",
            mediaId: "777",
            caption: "   ",
          }) as { image: object }
        ).image,
    ).toBe(false);
  });

  test("a document names its file and carries its words", () => {
    expect(
      buildMediaBody({
        to: "+34600112233",
        kind: "document",
        mediaId: "999",
        caption: " Las tarifas ",
        filename: " Tarifas.pdf ",
      }),
    ).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "+34600112233",
      type: "document",
      document: { id: "999", caption: "Las tarifas", filename: "Tarifas.pdf" },
    });
    expect(
      buildMediaBody({ to: "+34600112233", kind: "document", mediaId: "999" }),
    ).toMatchObject({ document: { id: "999" } });
  });

  test("an audio never carries words: Meta refuses a caption on one", () => {
    expect(
      buildMediaBody({
        to: "+34600112233",
        kind: "audio",
        mediaId: "888",
        caption: "esto no va",
      }),
    ).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "+34600112233",
      type: "audio",
      audio: { id: "888" },
    });
  });
});

describe("uploadMedia", () => {
  test("hands the file to the number's media endpoint as a form, with the token and no JSON content type", async () => {
    const calls = mockFetch([json({ id: "777001" })]);
    const result = await withEnv(CONFIGURED, () => uploadMedia(FILE));
    expect(result).toEqual({ status: "uploaded", mediaId: "777001" });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toMatch(
      /^https:\/\/graph\.facebook\.com\/v[\d.]+\/111\/media$/,
    );
    expect(calls[0]!.init.method).toBe("POST");
    expect(headers(calls[0]).Authorization).toBe("Bearer secret-token");
    // A form sets its own content type, with its boundary.
    expect("Content-Type" in headers(calls[0])).toBe(false);
    const form = calls[0]!.init.body as FormData;
    expect(form.get("messaging_product")).toBe("whatsapp");
    expect(form.get("type")).toBe("image/jpeg");
    const sent = form.get("file") as File;
    expect(sent.type).toBe("image/jpeg");
    expect(sent.size).toBe(FILE.bytes.byteLength);
  });

  test("without credentials nothing is asked", async () => {
    const calls = forbidFetch();
    expect(await withEnv({}, () => uploadMedia(FILE))).toEqual({
      status: "skipped",
    });
    expect(calls).toEqual([]);
  });

  test("a refusal, an answer with no id, and a network that fails are all `failed`: nothing reached the client", async () => {
    mockFetch([
      json({ error: { message: "Unsupported file", code: 131053 } }, 400),
    ]);
    expect(await withEnv(CONFIGURED, () => uploadMedia(FILE))).toEqual({
      status: "failed",
      error: "Unsupported file",
      code: 131053,
    });
    mockFetch([json({})]);
    expect((await withEnv(CONFIGURED, () => uploadMedia(FILE))).status).toBe(
      "failed",
    );
    mockFetch([json({ id: "../../etc" })]);
    expect((await withEnv(CONFIGURED, () => uploadMedia(FILE))).status).toBe(
      "failed",
    );
    mockFetch([new Error("socket hang up")]);
    expect(await withEnv(CONFIGURED, () => uploadMedia(FILE))).toEqual({
      status: "failed",
      error: "socket hang up",
    });
  });
});

describe("sendMediaMessage", () => {
  const SEND = {
    to: "+34600112233",
    kind: "image" as const,
    mediaId: "777001",
    caption: "Hola",
  };

  test("posts the message and answers Meta's id", async () => {
    const calls = mockFetch([json({ messages: [{ id: "wamid.OUT" }] })]);
    expect(await withEnv(CONFIGURED, () => sendMediaMessage(SEND))).toEqual({
      status: "sent",
      providerId: "wamid.OUT",
    });
    expect(calls[0]!.url).toMatch(/\/111\/messages$/);
    expect(headers(calls[0])["Content-Type"]).toBe("application/json");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual(
      buildMediaBody(SEND),
    );
  });

  test("the window closed (131047) is its own answer", async () => {
    mockFetch([
      json(
        { error: { message: "Re-engagement", code: WINDOW_CLOSED_CODE } },
        400,
      ),
    ]);
    expect(await withEnv(CONFIGURED, () => sendMediaMessage(SEND))).toEqual({
      status: "window_closed",
      error: "Re-engagement",
      code: WINDOW_CLOSED_CODE,
    });
  });

  test("a 5xx and a request with no answer do not prove it did not go: `ambiguous`", async () => {
    mockFetch([json({ error: { message: "oops" } }, 503)]);
    expect(
      await withEnv(CONFIGURED, () => sendMediaMessage(SEND)),
    ).toMatchObject({ status: "failed", ambiguous: true });
    mockFetch([new Error("timeout")]);
    expect(
      await withEnv(CONFIGURED, () => sendMediaMessage(SEND)),
    ).toMatchObject({ status: "failed", ambiguous: true });
  });

  test("a plain refusal is a plain `failed`, with Meta's code", async () => {
    mockFetch([json({ error: { message: "Bad media", code: 131053 } }, 400)]);
    const result = await withEnv(CONFIGURED, () => sendMediaMessage(SEND));
    expect(result).toEqual({
      status: "failed",
      error: "Bad media",
      code: 131053,
    });
  });

  test("what cannot be sent at all never reaches the network: a bad id, a bad number, words over the limit", async () => {
    const calls = forbidFetch();
    for (const bad of [
      { ...SEND, mediaId: "../x" },
      { ...SEND, to: "not a number" },
      { ...SEND, caption: "a".repeat(MEDIA_CAPTION_MAX + 1) },
    ]) {
      expect(
        (await withEnv(CONFIGURED, () => sendMediaMessage(bad))).status,
      ).toBe("failed");
    }
    expect(calls).toEqual([]);
  });

  test("without credentials it is `skipped`", async () => {
    const calls = forbidFetch();
    expect(await withEnv({}, () => sendMediaMessage(SEND))).toEqual({
      status: "skipped",
    });
    expect(calls).toEqual([]);
  });
});
