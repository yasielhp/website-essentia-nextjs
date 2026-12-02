import { describe, expect, test } from "bun:test";
import {
  ACCESS_TOKEN_COOKIE,
  LEGACY_ACCESS_TOKEN_COOKIE,
  LEGACY_REFRESH_TOKEN_COOKIE,
  LEGACY_SESSION_COOKIES,
  REFRESH_TOKEN_COOKIE,
  isTokenExpiring,
  jwtExpiresAt,
  readCookieValue,
} from "./session-cookies";

function jwt(claims: Record<string, unknown>): string {
  const b64 = (value: unknown) =>
    Buffer.from(JSON.stringify(value))
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
  return `${b64({ alg: "HS256", typ: "JWT" })}.${b64(claims)}.signature`;
}

describe("session cookie names", () => {
  test("the new names are ours and the old ones are the Insforge ones", () => {
    expect(ACCESS_TOKEN_COOKIE).toBe("essentia_access_token");
    expect(REFRESH_TOKEN_COOKIE).toBe("essentia_refresh_token");
    expect(LEGACY_ACCESS_TOKEN_COOKIE).toBe("insforge_access_token");
    expect(LEGACY_REFRESH_TOKEN_COOKIE).toBe("insforge_refresh_token");
    expect([...LEGACY_SESSION_COOKIES]).toEqual([
      "insforge_access_token",
      "insforge_refresh_token",
    ]);
  });

  test("no new name equals an old one", () => {
    const all = [
      ACCESS_TOKEN_COOKIE,
      REFRESH_TOKEN_COOKIE,
      ...LEGACY_SESSION_COOKIES,
    ];
    expect(new Set(all).size).toBe(4);
  });
});

describe("readCookieValue", () => {
  test("reads one cookie among several", () => {
    const header = "a=1; essentia_access_token=abc.def.ghi; b=2";
    expect(readCookieValue(header, "essentia_access_token")).toBe(
      "abc.def.ghi",
    );
    expect(readCookieValue(header, "a")).toBe("1");
  });

  test("a name that only ends the same is not the cookie", () => {
    expect(
      readCookieValue("x_essentia_access_token=1", "essentia_access_token"),
    ).toBeNull();
  });

  test("missing, empty and null are null", () => {
    expect(readCookieValue("a=1", "b")).toBeNull();
    expect(readCookieValue("b=", "b")).toBeNull();
    expect(readCookieValue(null, "b")).toBeNull();
    expect(readCookieValue("", "b")).toBeNull();
  });

  test("decodes, and a bad escape does not throw", () => {
    expect(readCookieValue("t=a%20b", "t")).toBe("a b");
    expect(readCookieValue("t=%E0%A4%A", "t")).toBe("%E0%A4%A");
  });
});

describe("jwtExpiresAt / isTokenExpiring", () => {
  const now = 1_800_000_000_000;

  test("reads exp", () => {
    expect(jwtExpiresAt(jwt({ exp: 1_800_000_100 }))).toBe(1_800_000_100);
  });

  test("a token that is not a JWT has no expiry and is never 'expiring'", () => {
    expect(jwtExpiresAt("not-a-token")).toBeNull();
    expect(jwtExpiresAt("a.b.c")).toBeNull();
    expect(jwtExpiresAt(jwt({ sub: "x" }))).toBeNull();
    expect(isTokenExpiring("not-a-token", 30, now)).toBe(false);
  });

  test("expiring inside the leeway, fresh outside it", () => {
    const exp = now / 1000 + 20;
    expect(isTokenExpiring(jwt({ exp }), 30, now)).toBe(true);
    expect(isTokenExpiring(jwt({ exp }), 10, now)).toBe(false);
    expect(isTokenExpiring(jwt({ exp: now / 1000 - 1 }), 0, now)).toBe(true);
  });
});
