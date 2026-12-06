import { afterEach, describe, expect, test } from "bun:test";
import {
  WINDOW_CLOSED_CODE,
  buildTextBody,
  downloadMedia,
  fetchMediaInfo,
  isAllowedMediaUrl,
  sendTextMessage,
} from "@/lib/whatsapp/client";
import { MAX_MEDIA_BYTES } from "@/lib/whatsapp/inbox/types";

/**
 * The additions of the inbox to the Meta client: free text, a file's address
 * and the file. Every request goes to a fake `fetch`; a test that could reach
 * the network fails instead.
 */

const ENV_KEYS = [
  "WHATSAPP_ACCESS_TOKEN",
  "WHATSAPP_PHONE_NUMBER_ID",
  "WHATSAPP_BUSINESS_ACCOUNT_ID",
  "WHATSAPP_API_VERSION",
] as const;

type Env = Partial<Record<(typeof ENV_KEYS)[number], string>>;

const CONFIGURED: Env = {
  WHATSAPP_ACCESS_TOKEN: "secret-token",
  WHATSAPP_PHONE_NUMBER_ID: "111",
};

/** Runs `fn` with exactly these WhatsApp variables, and puts the real ones back. */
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

/** Replaces fetch with a queue of canned answers and records every call. */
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

/** A fetch that fails the test if anything reaches the network. */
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

const authorization = (call: Call | undefined) =>
  (call?.init.headers as Record<string, string> | undefined)?.Authorization;

describe("buildTextBody", () => {
  test("is the JSON Meta wants for one text message", () => {
    expect(buildTextBody({ to: "+34600112233", body: "Hola" })).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "+34600112233",
      type: "text",
      text: { preview_url: false, body: "Hola" },
    });
  });

  test("a reply quotes the message it answers, and a preview is only on when asked", () => {
    expect(
      buildTextBody({
        to: "+34600112233",
        body: "Sí",
        replyToProviderId: "wamid.Q",
        previewUrl: true,
      }),
    ).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "+34600112233",
      type: "text",
      text: { preview_url: true, body: "Sí" },
      context: { message_id: "wamid.Q" },
    });
  });
});

describe("sendTextMessage", () => {
  const send = { to: "+34600112233", body: "Hola Ana, claro que sí." };

  test("without credentials is skipped and never touches the network", async () => {
    const calls = forbidFetch();
    expect(await withEnv({}, () => sendTextMessage(send))).toEqual({
      status: "skipped",
    });
    // The token alone is not enough: sending needs the number too.
    expect(
      await withEnv({ WHATSAPP_ACCESS_TOKEN: "t" }, () =>
        sendTextMessage(send),
      ),
    ).toEqual({ status: "skipped" });
    expect(calls).toEqual([]);
  });

  test("posts the text to the phone number's messages with the bearer token, and gives back Meta's id", async () => {
    const calls = mockFetch([json({ messages: [{ id: "wamid.OUT1" }] })]);
    const result = await withEnv(CONFIGURED, () => sendTextMessage(send));

    expect(result).toEqual({ status: "sent", providerId: "wamid.OUT1" });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://graph.facebook.com/v21.0/111/messages");
    expect(calls[0]?.init.method).toBe("POST");
    expect(authorization(calls[0])).toBe("Bearer secret-token");
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual(
      buildTextBody(send),
    );
  });

  test("an accepted message with no id in the answer is still sent", async () => {
    mockFetch([json({})]);
    expect(await withEnv(CONFIGURED, () => sendTextMessage(send))).toEqual({
      status: "sent",
      providerId: null,
    });
    mockFetch([new Response("not json", { status: 200 })]);
    expect(await withEnv(CONFIGURED, () => sendTextMessage(send))).toEqual({
      status: "sent",
      providerId: null,
    });
  });

  test("error 131047 is its own answer: the window is closed", async () => {
    mockFetch([
      json(
        {
          error: {
            code: 131047,
            message: "Re-engagement message",
            error_data: { details: "More than 24 hours have passed" },
          },
        },
        400,
      ),
    ]);
    const result = await withEnv(CONFIGURED, () => sendTextMessage(send));
    expect(result).toEqual({
      status: "window_closed",
      error: "More than 24 hours have passed",
      code: WINDOW_CLOSED_CODE,
    });
    expect(WINDOW_CLOSED_CODE).toBe(131047);
  });

  test("any other refusal is a failure with Meta's code, and NOT ambiguous", async () => {
    mockFetch([
      json({ error: { code: 131026, message: "Message undeliverable" } }, 400),
    ]);
    expect(await withEnv(CONFIGURED, () => sendTextMessage(send))).toEqual({
      status: "failed",
      error: "Message undeliverable",
      code: 131026,
    });
  });

  test("a refusal whose body is not JSON still says what the status was", async () => {
    mockFetch([new Response("<html>bad gateway</html>", { status: 400 })]);
    expect(await withEnv(CONFIGURED, () => sendTextMessage(send))).toEqual({
      status: "failed",
      error: "Meta 400",
    });
  });

  test("a 5xx may have been accepted: it is ambiguous", async () => {
    mockFetch([json({ error: { message: "boom", code: 1 } }, 503)]);
    expect(await withEnv(CONFIGURED, () => sendTextMessage(send))).toEqual({
      status: "failed",
      error: "boom",
      code: 1,
      ambiguous: true,
    });
    mockFetch([new Response("gateway", { status: 502 })]);
    expect(await withEnv(CONFIGURED, () => sendTextMessage(send))).toEqual({
      status: "failed",
      error: "Meta 502",
      ambiguous: true,
    });
  });

  test("a timeout or a dropped connection never throws and is ambiguous", async () => {
    mockFetch([new Error("The operation timed out")]);
    expect(await withEnv(CONFIGURED, () => sendTextMessage(send))).toEqual({
      status: "failed",
      error: "The operation timed out",
      ambiguous: true,
    });
    mockFetch([Object.assign(new Error("aborted"), { name: "TimeoutError" })]);
    const result = await withEnv(CONFIGURED, () => sendTextMessage(send));
    expect(result).toMatchObject({ status: "failed", ambiguous: true });
  });

  test("a text that cannot be sent fails before any request, and is not ambiguous", async () => {
    const calls = forbidFetch();
    const smiles = String.fromCodePoint(0x1f600);
    for (const bad of [
      { ...send, body: "" },
      { ...send, body: "   \n\t " },
      { ...send, body: "x".repeat(4097) },
      { ...send, body: smiles.repeat(4097) },
      { ...send, to: "" },
      { ...send, to: "600112233 " },
      { ...send, to: "+34 600 112 233" },
      { ...send, to: "+34abc" },
      { ...send, body: undefined as unknown as string },
    ]) {
      const result = await withEnv(CONFIGURED, () => sendTextMessage(bad));
      expect(result.status).toBe("failed");
      expect(result).not.toHaveProperty("ambiguous");
    }
    expect(calls).toEqual([]);
  });

  test("the longest text there is goes out", async () => {
    mockFetch([json({ messages: [{ id: "wamid.LONG" }] })]);
    const smiles = String.fromCodePoint(0x1f600).repeat(4096);
    expect(
      await withEnv(CONFIGURED, () =>
        sendTextMessage({ ...send, body: smiles }),
      ),
    ).toEqual({ status: "sent", providerId: "wamid.LONG" });
  });
});

describe("isAllowedMediaUrl", () => {
  test("accepts https addresses on Meta's hosts, with a path and a query", () => {
    for (const url of [
      "https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=123&ext=1&hash=abc",
      "https://scontent.xx.fbcdn.net/v/t39/file.jpg?oh=1",
      "https://scontent-mad1-1.xx.fbcdn.net/x",
      "https://graph.facebook.com/v21.0/123",
      "https://lookaside.fbsbx.com:443/x",
      // The parser lower-cases the host, so this is the same host.
      "https://LOOKASIDE.FBSBX.COM/x",
    ]) {
      expect({ url, allowed: isAllowedMediaUrl(url) }).toEqual({
        url,
        allowed: true,
      });
    }
  });

  test("refuses everything else: other hosts, look-alikes, tricks with credentials, other schemes", () => {
    for (const url of [
      "http://lookaside.fbsbx.com/x",
      "https://evil.com/x",
      "https://lookaside.fbsbx.com@evil.com/x",
      "https://evil.com@lookaside.fbsbx.com/x",
      "https://user:pass@lookaside.fbsbx.com/x",
      "https://evil.com\\@lookaside.fbsbx.com/x",
      "https://lookaside.fbsbx.com.evil.com/x",
      "https://evilfbcdn.net/x",
      "https://fbcdn.net.evil.com/x",
      "https://xfbcdn.net/x",
      "https://fbcdn.net/x",
      "https://evil-lookaside.fbsbx.com.attacker.test/x",
      "https://notfacebook.com/x",
      "https://facebook.com.evil.com/x",
      "https://other.fbsbx.com/x",
      "https://lookaside.fbsbx.com./x",
      "https://scontent.xx.fbcdn.net./x",
      "https://lookaside.fbsbx.com:8443/x",
      "https://lookaside.fbsbx.com:80/x",
      "https://127.0.0.1/x",
      "https://[::1]/x",
      "https://169.254.169.254/latest/meta-data",
      "https://2130706433/x",
      "https://localhost/x",
      "ftp://lookaside.fbsbx.com/x",
      "file:///etc/passwd",
      "javascript:alert(1)",
      "//lookaside.fbsbx.com/x",
      "lookaside.fbsbx.com/x",
      "",
      "not a url",
    ]) {
      expect({ url, allowed: isAllowedMediaUrl(url) }).toEqual({
        url,
        allowed: false,
      });
    }
    expect(isAllowedMediaUrl(undefined as unknown as string)).toBe(false);
    expect(isAllowedMediaUrl(null as unknown as string)).toBe(false);
  });
});

describe("fetchMediaInfo", () => {
  const FILE_URL =
    "https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1&ext=2&hash=3";

  test("without the token is not configured, with no request", async () => {
    const calls = forbidFetch();
    expect(await withEnv({}, () => fetchMediaInfo("123"))).toEqual({
      status: "not_configured",
    });
    expect(calls).toEqual([]);
  });

  test("asks Meta for the id, with the token, and gives back the address and what Meta says of the file", async () => {
    const calls = mockFetch([
      json({
        url: FILE_URL,
        mime_type: "image/jpeg",
        sha256: "abc123",
        file_size: 4321,
        id: "123",
        messaging_product: "whatsapp",
      }),
    ]);
    const result = await withEnv(CONFIGURED, () => fetchMediaInfo("123"));
    expect(result).toEqual({
      status: "ok",
      url: FILE_URL,
      mimeType: "image/jpeg",
      sha256: "abc123",
      fileSize: 4321,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://graph.facebook.com/v21.0/123");
    expect(calls[0]?.init.method).toBeUndefined();
    expect(authorization(calls[0])).toBe("Bearer secret-token");
    // A redirect from Graph would replay the token elsewhere.
    expect(calls[0]?.init.redirect).toBe("error");
  });

  test("only the token is needed, not the phone number", async () => {
    mockFetch([json({ url: FILE_URL })]);
    const result = await withEnv({ WHATSAPP_ACCESS_TOKEN: "t" }, () =>
      fetchMediaInfo("123"),
    );
    expect(result).toEqual({
      status: "ok",
      url: FILE_URL,
      mimeType: null,
      sha256: null,
      fileSize: null,
    });
  });

  test("an id that is not a plain token never reaches a URL", async () => {
    const calls = forbidFetch();
    for (const id of [
      "",
      "../me",
      "123/../me",
      "123?fields=access_token",
      "1 2",
      "123#x",
      "https://evil.com/x",
      "a".repeat(129),
      "12\n3",
      undefined as unknown as string,
      42 as unknown as string,
    ]) {
      expect(await withEnv(CONFIGURED, () => fetchMediaInfo(id))).toEqual({
        status: "failed",
        error: "Invalid media id",
        retryable: false,
      });
    }
    expect(calls).toEqual([]);
  });

  test("an address on another host is refused: our token is not sent there", async () => {
    for (const url of [
      "https://evil.com/file",
      "http://lookaside.fbsbx.com/file",
      "https://lookaside.fbsbx.com@evil.com/file",
    ]) {
      mockFetch([json({ url })]);
      expect(await withEnv(CONFIGURED, () => fetchMediaInfo("123"))).toEqual({
        status: "failed",
        error: "Meta returned a media URL on an unexpected host",
        retryable: false,
      });
    }
    mockFetch([json({ mime_type: "image/png" })]);
    expect(await withEnv(CONFIGURED, () => fetchMediaInfo("123"))).toEqual({
      status: "failed",
      error: "Meta returned no media URL",
      retryable: false,
    });
  });

  test("a file Meta no longer has is `gone`: 404, or the 'object does not exist' error", async () => {
    mockFetch([json({ error: { message: "x" } }, 404)]);
    expect(await withEnv(CONFIGURED, () => fetchMediaInfo("123"))).toEqual({
      status: "gone",
    });
    mockFetch([
      json(
        {
          error: {
            message: "(#100) Object with ID '123' does not exist",
            code: 100,
            error_subcode: 33,
          },
        },
        400,
      ),
    ]);
    expect(await withEnv(CONFIGURED, () => fetchMediaInfo("123"))).toEqual({
      status: "gone",
    });
  });

  test("other refusals are failures; the ones that may pass are retryable", async () => {
    mockFetch([json({ error: { message: "bad param", code: 100 } }, 400)]);
    expect(await withEnv(CONFIGURED, () => fetchMediaInfo("123"))).toEqual({
      status: "failed",
      error: "bad param",
      retryable: false,
    });
    for (const status of [500, 502, 429, 401, 403]) {
      mockFetch([new Response("nope", { status })]);
      expect(await withEnv(CONFIGURED, () => fetchMediaInfo("123"))).toEqual({
        status: "failed",
        error: `Meta ${status}`,
        retryable: true,
      });
    }
  });

  test("a rate limit or a temporary error of the Graph API is retryable even when it comes as a 400", async () => {
    for (const error of [
      { message: "(#4) Application request limit reached", code: 4 },
      { message: "(#17) User request limit reached", code: 17 },
      {
        message: "(#613) Calls to this api have exceeded the rate limit",
        code: 613,
      },
      { message: "Rate limit hit", code: 80007 },
      { message: "An unknown error occurred", code: 1 },
      { message: "Something went wrong", code: 100, is_transient: true },
    ]) {
      mockFetch([json({ error }, 400)]);
      expect(await withEnv(CONFIGURED, () => fetchMediaInfo("123"))).toEqual({
        status: "failed",
        error: error.message,
        retryable: true,
      });
    }
    // A bad parameter is not transient, and neither is a transient flag that is not `true`.
    mockFetch([
      json({ error: { message: "bad", code: 100, is_transient: "yes" } }, 400),
    ]);
    expect(await withEnv(CONFIGURED, () => fetchMediaInfo("123"))).toEqual({
      status: "failed",
      error: "bad",
      retryable: false,
    });
  });

  test("a network error never throws and may be tried again; a redirect is an error", async () => {
    mockFetch([new Error("ECONNRESET")]);
    expect(await withEnv(CONFIGURED, () => fetchMediaInfo("123"))).toEqual({
      status: "failed",
      error: "ECONNRESET",
      retryable: true,
    });
  });
});

describe("downloadMedia", () => {
  const URL_OK =
    "https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1";
  const bytesOf = (n: number, fill = 7) => new Uint8Array(n).fill(fill);
  const file = (body: BodyInit | null, headers: Record<string, string> = {}) =>
    new Response(body, { status: 200, headers });

  test("without the token is not configured, with no request", async () => {
    const calls = forbidFetch();
    expect(await withEnv({}, () => downloadMedia(URL_OK))).toEqual({
      status: "not_configured",
    });
    expect(calls).toEqual([]);
  });

  test("downloads the file with the bearer token, never following a redirect by itself", async () => {
    const calls = mockFetch([
      file(bytesOf(10), { "content-type": "image/jpeg" }),
    ]);
    const result = await withEnv(CONFIGURED, () => downloadMedia(URL_OK));
    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(Array.from(result.bytes)).toEqual(Array.from(bytesOf(10)));
      expect(result.contentType).toBe("image/jpeg");
    }
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(URL_OK);
    expect(authorization(calls[0])).toBe("Bearer secret-token");
    expect(calls[0]?.init.redirect).toBe("manual");
  });

  test("a file in several chunks comes back whole and in order", async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]));
        controller.enqueue(new Uint8Array([4, 5]));
        controller.enqueue(new Uint8Array([6]));
        controller.close();
      },
    });
    mockFetch([file(body)]);
    const result = await withEnv(CONFIGURED, () => downloadMedia(URL_OK));
    expect(result.status === "ok" && Array.from(result.bytes)).toEqual([
      1, 2, 3, 4, 5, 6,
    ]);
  });

  test("an address that is not Meta's is refused before any request: the token stays home", async () => {
    const calls = forbidFetch();
    for (const url of [
      "https://evil.com/f",
      "http://lookaside.fbsbx.com/f",
      "https://lookaside.fbsbx.com@evil.com/f",
      "https://fbcdn.net.evil.com/f",
      "https://evilfbcdn.net/f",
      "https://169.254.169.254/f",
      "",
    ]) {
      expect(await withEnv(CONFIGURED, () => downloadMedia(url))).toEqual({
        status: "failed",
        error: "The media URL is not on a host of Meta's",
        retryable: false,
      });
    }
    expect(calls).toEqual([]);
  });

  test("a redirect to another Meta host is followed by hand, with the token on each step", async () => {
    const calls = mockFetch([
      new Response(null, {
        status: 302,
        headers: { location: "https://scontent.xx.fbcdn.net/v/f.jpg" },
      }),
      file(bytesOf(3)),
    ]);
    const result = await withEnv(CONFIGURED, () => downloadMedia(URL_OK));
    expect(result.status).toBe("ok");
    expect(calls.map((c) => c.url)).toEqual([
      URL_OK,
      "https://scontent.xx.fbcdn.net/v/f.jpg",
    ]);
    expect(calls.map(authorization)).toEqual([
      "Bearer secret-token",
      "Bearer secret-token",
    ]);
  });

  test("a relative redirect is resolved against the address that sent it", async () => {
    const calls = mockFetch([
      new Response(null, { status: 307, headers: { location: "/other/path" } }),
      file(bytesOf(2)),
    ]);
    await withEnv(CONFIGURED, () => downloadMedia(URL_OK));
    expect(calls[1]?.url).toBe("https://lookaside.fbsbx.com/other/path");
  });

  test("a redirect anywhere else is never followed, so the token never goes there", async () => {
    for (const location of [
      "https://evil.com/steal",
      "http://lookaside.fbsbx.com/f",
      "https://lookaside.fbsbx.com@evil.com/f",
      "https://169.254.169.254/latest",
      "ftp://lookaside.fbsbx.com/f",
    ]) {
      const calls = mockFetch([
        new Response(null, { status: 302, headers: { location } }),
      ]);
      expect(await withEnv(CONFIGURED, () => downloadMedia(URL_OK))).toEqual({
        status: "failed",
        error: "The media URL is not on a host of Meta's",
        retryable: false,
      });
      expect(calls).toHaveLength(1);
    }
  });

  test("redirects have a limit, and one that leads nowhere is a failure", async () => {
    const hop = () =>
      new Response(null, {
        status: 302,
        headers: { location: "https://lookaside.fbsbx.com/again" },
      });
    const calls = mockFetch([hop(), hop(), hop(), hop(), hop()]);
    expect(await withEnv(CONFIGURED, () => downloadMedia(URL_OK))).toEqual({
      status: "failed",
      error: "The media URL redirected too many times",
      retryable: false,
    });
    expect(calls).toHaveLength(4);

    mockFetch([new Response(null, { status: 302 })]);
    expect(await withEnv(CONFIGURED, () => downloadMedia(URL_OK))).toEqual({
      status: "failed",
      error: "The media URL redirected nowhere",
      retryable: false,
    });
  });

  test("a refusal from Meta is a failure; the ones that may pass are retryable", async () => {
    for (const [status, retryable] of [
      [404, false],
      [400, false],
      [410, false],
      [500, true],
      [503, true],
      [429, true],
      [401, true],
    ] as const) {
      mockFetch([new Response("no", { status })]);
      expect(await withEnv(CONFIGURED, () => downloadMedia(URL_OK))).toEqual({
        status: "failed",
        error: `Meta ${status}`,
        retryable,
      });
    }
  });

  test("a dropped connection never throws and may be tried again", async () => {
    mockFetch([new Error("socket hang up")]);
    expect(await withEnv(CONFIGURED, () => downloadMedia(URL_OK))).toEqual({
      status: "failed",
      error: "socket hang up",
      retryable: true,
    });
  });

  test("an empty answer is a failure, not an empty file", async () => {
    mockFetch([file(null)]);
    expect(
      await withEnv(CONFIGURED, () => downloadMedia(URL_OK)),
    ).toMatchObject({
      status: "failed",
    });
    mockFetch([file(new Uint8Array(0))]);
    expect(
      await withEnv(CONFIGURED, () => downloadMedia(URL_OK)),
    ).toMatchObject({
      status: "failed",
      error: "Meta returned an empty file",
    });
  });

  describe("the size cap", () => {
    test("the default is 25 MB", () => {
      expect(MAX_MEDIA_BYTES).toBe(25 * 1024 * 1024);
    });

    test("a file of exactly the cap is kept; one byte more is too large", async () => {
      mockFetch([file(bytesOf(100))]);
      expect(
        (
          await withEnv(CONFIGURED, () =>
            downloadMedia(URL_OK, { maxBytes: 100 }),
          )
        ).status,
      ).toBe("ok");
      mockFetch([file(bytesOf(101))]);
      expect(
        await withEnv(CONFIGURED, () =>
          downloadMedia(URL_OK, { maxBytes: 100 }),
        ),
      ).toEqual({ status: "too_large" });
    });

    test("a declared size above the cap is too large without reading the body", async () => {
      let pulled = 0;
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          pulled += 1;
          controller.enqueue(bytesOf(10));
        },
      });
      mockFetch([file(body, { "content-length": "999999999" })]);
      expect(
        await withEnv(CONFIGURED, () =>
          downloadMedia(URL_OK, { maxBytes: 100 }),
        ),
      ).toEqual({ status: "too_large" });
      expect(pulled).toBeLessThanOrEqual(1);
    });

    test("a LYING content-length does not let a bigger file through: the bytes are counted as they arrive", async () => {
      mockFetch([file(bytesOf(5000), { "content-length": "10" })]);
      expect(
        await withEnv(CONFIGURED, () =>
          downloadMedia(URL_OK, { maxBytes: 100 }),
        ),
      ).toEqual({ status: "too_large" });
      mockFetch([file(bytesOf(5000), { "content-length": "not a number" })]);
      expect(
        await withEnv(CONFIGURED, () =>
          downloadMedia(URL_OK, { maxBytes: 100 }),
        ),
      ).toEqual({ status: "too_large" });
    });

    test("an endless stream is stopped at the cap, and the connection is cancelled", async () => {
      const state = { pulls: 0, cancelled: false };
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          state.pulls += 1;
          controller.enqueue(bytesOf(40));
        },
        cancel() {
          state.cancelled = true;
        },
      });
      mockFetch([file(body)]);
      expect(
        await withEnv(CONFIGURED, () =>
          downloadMedia(URL_OK, { maxBytes: 100 }),
        ),
      ).toEqual({ status: "too_large" });
      expect(state.cancelled).toBe(true);
      // 3 chunks of 40 cross 100; a few more may have been prefetched, not thousands.
      expect(state.pulls).toBeLessThan(10);
    });
  });
});
