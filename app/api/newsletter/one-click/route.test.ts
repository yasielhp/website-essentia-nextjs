import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { NextRequest } from "next/server";
import {
  isUnsubscribeToken,
  ONE_CLICK_PATH,
  oneClickUnsubscribeUrl,
  unsubscribePagePath,
} from "@/lib/one-click-unsubscribe";

/**
 * The one-click unsubscribe (RFC 8058): the address the `List-Unsubscribe`
 * header of every campaign and of the welcome code points at. Gmail and Yahoo
 * POST to it and tell the person she is off the list, so a POST must REALLY
 * take her off, and a GET (a link scanner, a person opening it by hand) must
 * take nobody off. The newsletter's writer is replaced; `mock.module` is
 * process-wide, so the real module is put back afterwards.
 */

const TOKEN = "11111111-2222-4333-8444-555555555555";
const realNewsletter = await import("@/lib/newsletter");

let lookups: string[] = [];
let written: { email: string; subscribed: boolean }[] = [];
let lookup: { email: string | null } | { failed: true } = {
  email: "ana@example.test",
};
let writeOk = true;

mock.module("@/lib/newsletter", () => ({
  ...realNewsletter,
  lookupUnsubscribeToken: async (token: string) => {
    lookups.push(token);
    return lookup;
  },
  setNewsletterState: async (email: string, subscribed: boolean) => {
    written.push({ email, subscribed });
    return writeOk ? { ok: true } : { ok: false, error: "resend" };
  },
}));

const { GET, POST } = await import("./route");

afterAll(() => {
  mock.module("@/lib/newsletter", () => realNewsletter);
});

beforeEach(() => {
  lookups = [];
  written = [];
  lookup = { email: "ana@example.test" };
  writeOk = true;
});

const at = (query: string, method: "GET" | "POST") =>
  new NextRequest(`https://app.example.test${ONE_CLICK_PATH}${query}`, {
    method,
    ...(method === "POST"
      ? {
          body: "List-Unsubscribe=One-Click",
          headers: { "content-type": "application/x-www-form-urlencoded" },
        }
      : {}),
  });

describe("the address the header carries", () => {
  test("is the one-click route with the token, and the language only for a GET's page", () => {
    expect(
      oneClickUnsubscribeUrl("https://app.example.test/", TOKEN, "es"),
    ).toBe(`https://app.example.test${ONE_CLICK_PATH}?token=${TOKEN}&lang=es`);
    expect(
      oneClickUnsubscribeUrl("https://app.example.test", TOKEN, "en"),
    ).toBe(`https://app.example.test${ONE_CLICK_PATH}?token=${TOKEN}`);
    expect(unsubscribePagePath(TOKEN, "es")).toBe(
      `/es/newsletter/unsubscribe?token=${TOKEN}`,
    );
  });

  test("a token is a uuid and nothing else", () => {
    expect(isUnsubscribeToken(TOKEN)).toBe(true);
    for (const bad of ["", "abc", `${TOKEN}x`, null, 5, "ana@example.test"]) {
      expect(isUnsubscribeToken(bad)).toBe(false);
    }
  });
});

describe("POST: what Gmail and Yahoo send", () => {
  test("takes the holder of the token off the list, and says so", async () => {
    const res = await POST(at(`?token=${TOKEN}&lang=es`, "POST"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(lookups).toEqual([TOKEN]);
    expect(written).toEqual([{ email: "ana@example.test", subscribed: false }]);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  test("twice is once: the second is the same answer", async () => {
    await POST(at(`?token=${TOKEN}`, "POST"));
    const again = await POST(at(`?token=${TOKEN}`, "POST"));
    expect(again.status).toBe(200);
    expect(written).toHaveLength(2);
    expect(written.every((w) => w.subscribed === false)).toBe(true);
  });

  test("a token that matches nobody is the same 200: nothing to send to, and nothing told", async () => {
    lookup = { email: null };
    const res = await POST(at(`?token=${TOKEN}`, "POST"));
    expect(res.status).toBe(200);
    expect(written).toEqual([]);
  });

  test("something that is not a token is refused before anything is read", async () => {
    for (const query of ["", "?token=", "?token=abc", `?token=${TOKEN}x`]) {
      const res = await POST(at(query, "POST"));
      expect(res.status).toBe(400);
    }
    expect(lookups).toEqual([]);
    expect(written).toEqual([]);
  });

  test("a read or a write that fails is NOT «done»: 503, so the provider can try again", async () => {
    lookup = { failed: true };
    expect((await POST(at(`?token=${TOKEN}`, "POST"))).status).toBe(503);
    expect(written).toEqual([]);

    lookup = { email: "ana@example.test" };
    writeOk = false;
    expect((await POST(at(`?token=${TOKEN}`, "POST"))).status).toBe(503);
  });
});

describe("GET: a person, or a link scanner", () => {
  test("unsubscribes nobody and is sent to the page, in its language, which asks first", async () => {
    const es = await GET(at(`?token=${TOKEN}&lang=es`, "GET"));
    expect(es.status).toBe(303);
    expect(es.headers.get("location")).toBe(
      `https://app.example.test/es/newsletter/unsubscribe?token=${TOKEN}`,
    );
    const en = await GET(at(`?token=${TOKEN}`, "GET"));
    expect(en.headers.get("location")).toBe(
      `https://app.example.test/newsletter/unsubscribe?token=${TOKEN}`,
    );
    const junk = await GET(at("?token=nope", "GET"));
    expect(junk.headers.get("location")).toBe("https://app.example.test/");
    expect(lookups).toEqual([]);
    expect(written).toEqual([]);
  });
});
