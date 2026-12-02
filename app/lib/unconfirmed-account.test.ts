import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";

let account: Record<string, unknown> | null;
let userAnswer: {
  data: { user: Record<string, unknown> | null } | null;
  error: { status?: number } | null;
};
let throwOnRead = false;

const real = {
  admin: { ...(await import("@/lib/insforge-admin")) },
  security: { ...(await import("@/lib/auth-security")) },
};
mock.module("@/lib/insforge-admin", () => ({
  ...real.admin,
  getAdminClient: () => ({
    auth: {
      admin: {
        getUserById: async () => {
          if (throwOnRead) throw new Error("socket hang up");
          return userAnswer;
        },
      },
    },
  }),
}));
mock.module("@/lib/auth-security", () => ({
  ...real.security,
  findAccount: async () => account,
}));
const saved = console.error;
afterAll(() => {
  mock.module("@/lib/insforge-admin", () => real.admin);
  mock.module("@/lib/auth-security", () => real.security);
  console.error = saved;
});

const { findUnconfirmedAccount } = await import("@/lib/unconfirmed-account");

beforeEach(() => {
  console.error = () => {};
  throwOnRead = false;
  account = { id: "u1", email: "ana@example.com", name: "Ana", locale: "es" };
  userAnswer = { data: { user: { email_confirmed_at: null } }, error: null };
});

describe("findUnconfirmedAccount", () => {
  test("an account whose address was never confirmed", async () => {
    expect(await findUnconfirmedAccount("ana@example.com")).toEqual({
      status: "unconfirmed",
      account,
    } as never);
  });

  test("a confirmed account (by either field) is not eligible", async () => {
    userAnswer = {
      data: { user: { email_confirmed_at: "2026-01-01T00:00:00Z" } },
      error: null,
    };
    expect(await findUnconfirmedAccount("ana@example.com")).toEqual({
      status: "not_eligible",
    });
    userAnswer = {
      data: { user: { confirmed_at: "2026-01-01T00:00:00Z" } },
      error: null,
    };
    expect(await findUnconfirmedAccount("ana@example.com")).toEqual({
      status: "not_eligible",
    });
  });

  test("no profile for the address, or no user behind it, is not eligible", async () => {
    account = null;
    expect(await findUnconfirmedAccount("nobody@example.com")).toEqual({
      status: "not_eligible",
    });
    account = { id: "u1", email: "ana@example.com", name: "Ana", locale: "es" };
    userAnswer = { data: null, error: { status: 404 } };
    expect(await findUnconfirmedAccount("ana@example.com")).toEqual({
      status: "not_eligible",
    });
  });

  test("an Auth server that cannot answer is `unavailable`, never an answer about the address", async () => {
    userAnswer = { data: null, error: { status: 503 } };
    expect(await findUnconfirmedAccount("ana@example.com")).toEqual({
      status: "unavailable",
    });
    throwOnRead = true;
    expect(await findUnconfirmedAccount("ana@example.com")).toEqual({
      status: "unavailable",
    });
  });
});
