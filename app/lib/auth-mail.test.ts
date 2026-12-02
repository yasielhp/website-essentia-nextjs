import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";

/**
 * The account emails that carry a code, run for real with the Auth server's
 * admin API, the profile lookup and the mailer replaced. Pinned: the reset
 * code is NEVER blind-copied to the office, a code that is not six digits is
 * never sent, a verification code is issued only for an unconfirmed account,
 * an unknown address sends nothing and says nothing, and no code, hash or link
 * is ever logged.
 */

type Link = {
  data: {
    properties?: {
      email_otp?: unknown;
      hashed_token?: string;
      action_link?: string;
    };
    user?: Record<string, unknown> | null;
  } | null;
  error: { status?: number; code?: string } | null;
};

let link: Link;
let userById: {
  data: { user: Record<string, unknown> | null } | null;
  error: unknown;
};
let account: Record<string, unknown> | null;
const linkRequests: unknown[] = [];
const sent: Record<string, unknown>[] = [];
let sendThrows = false;
const logged: unknown[][] = [];

const real = {
  admin: { ...(await import("@/lib/insforge-admin")) },
  security: { ...(await import("@/lib/auth-security")) },
  send: { ...(await import("@/emails/send")) },
};

mock.module("@/lib/insforge-admin", () => ({
  ...real.admin,
  getAdminClient: () => ({
    auth: {
      admin: {
        generateLink: async (input: unknown) => {
          linkRequests.push(input);
          return link;
        },
        getUserById: async () => userById,
      },
    },
  }),
}));
mock.module("@/lib/auth-security", () => ({
  ...real.security,
  findAccount: async () => account,
}));
mock.module("@/emails/send", () => ({
  ...real.send,
  sendEmail: async (message: Record<string, unknown>) => {
    if (sendThrows) throw new Error("resend down");
    sent.push(message);
    return { error: null, id: "m1" };
  },
}));

const saved = { error: console.error };
afterAll(() => {
  mock.module("@/lib/insforge-admin", () => real.admin);
  mock.module("@/lib/auth-security", () => real.security);
  mock.module("@/emails/send", () => real.send);
  console.error = saved.error;
});

const { sendAccountCode, deliverAfterResponse } =
  await import("@/lib/auth-mail");

beforeEach(() => {
  linkRequests.length = 0;
  sent.length = 0;
  logged.length = 0;
  sendThrows = false;
  console.error = (...args: unknown[]) => {
    logged.push(args);
  };
  account = { id: "u1", email: "ana@example.com", name: "Ana", locale: "es" };
  link = {
    data: {
      properties: {
        email_otp: "493021",
        hashed_token: "HASHED-SECRET",
        action_link: "https://auth.example/verify?token=LINK-SECRET",
      },
      user: { user_metadata: { name: "Ana Perez" } },
    },
    error: null,
  };
  userById = { data: { user: { email_confirmed_at: null } }, error: null };
});

describe("sendAccountCode: reset", () => {
  test("asks the admin API for a recovery code and emails it in the person's language, with NO blind copy", async () => {
    await sendAccountCode("reset", "ana@example.com");
    expect(linkRequests).toEqual([
      { type: "recovery", email: "ana@example.com" },
    ]);
    expect(sent).toHaveLength(1);
    const [message] = sent;
    expect(message.to).toBe("ana@example.com");
    expect(message.blindCopy).toBe(false);
    expect(String(message.subject)).toContain("restablecer");
    expect(String(message.html)).toContain("493021");
    expect(String(message.html)).toContain("Hola, Ana.");
    expect(String(message.html)).toContain('lang="es"');
  });

  test("no account on file: English, the name from the Auth user's metadata", async () => {
    account = null;
    await sendAccountCode("reset", "ana@example.com");
    expect(String(sent[0].subject)).toContain("reset code");
    expect(String(sent[0].html)).toContain("Hello, Ana.");
  });

  test("the email carries the code and no link", async () => {
    await sendAccountCode("reset", "ana@example.com");
    const html = String(sent[0].html);
    expect(html).not.toContain("LINK-SECRET");
    expect(html).not.toContain("HASHED-SECRET");
    expect(html).not.toMatch(/href="https:\/\/auth\.example/);
  });

  test("an address with no account sends nothing and logs nothing", async () => {
    link = { data: null, error: { status: 404, code: "user_not_found" } };
    await sendAccountCode("reset", "nobody@example.com");
    expect(sent).toEqual([]);
    expect(logged).toEqual([]);
  });

  for (const otp of ["12345", "1234567", "12ab56", "", null, 493021]) {
    test(`a code that is not six digits (${JSON.stringify(otp)}) is never sent`, async () => {
      link = {
        data: { properties: { email_otp: otp } },
        error: null,
      };
      await sendAccountCode("reset", "ana@example.com");
      expect(sent).toEqual([]);
      expect(logged).toHaveLength(1);
      expect(String(logged[0][0])).toContain("GOTRUE_MAILER_OTP_LENGTH");
    });
  }

  test("an outage of the Auth server is logged WITHOUT any code, hash or link", async () => {
    link = { data: null, error: { status: 503 } };
    await sendAccountCode("reset", "ana@example.com");
    expect(sent).toEqual([]);
    expect(logged).toHaveLength(1);
    expect(JSON.stringify(logged)).not.toMatch(/493021|HASHED|LINK/);
  });

  test("a mailer that throws never throws out of here, and nothing secret is logged", async () => {
    sendThrows = true;
    await sendAccountCode("reset", "ana@example.com");
    expect(logged).toHaveLength(1);
    expect(JSON.stringify(logged)).not.toContain("493021");
  });
});

describe("sendAccountCode: verify", () => {
  test("an unconfirmed account gets a code", async () => {
    await sendAccountCode("verify", "ana@example.com");
    expect(linkRequests).toEqual([
      { type: "magiclink", email: "ana@example.com" },
    ]);
    expect(sent).toHaveLength(1);
    expect(sent[0].blindCopy).toBe(false);
    expect(String(sent[0].html)).toContain("493021");
    expect(String(sent[0].subject)).toContain("verificación");
  });

  test("a CONFIRMED account gets nothing: the code would be a passwordless way in", async () => {
    userById = {
      data: { user: { email_confirmed_at: "2026-01-01T00:00:00Z" } },
      error: null,
    };
    await sendAccountCode("verify", "ana@example.com");
    expect(linkRequests).toEqual([]);
    expect(sent).toEqual([]);
  });

  test("an address with no profile gets nothing", async () => {
    account = null;
    await sendAccountCode("verify", "ana@example.com");
    expect(linkRequests).toEqual([]);
    expect(sent).toEqual([]);
  });

  test("a user the admin API cannot read gets nothing", async () => {
    userById = { data: null, error: { status: 404 } };
    await sendAccountCode("verify", "ana@example.com");
    expect(sent).toEqual([]);
  });
});

describe("deliverAfterResponse", () => {
  test("outside a request it waits for the work", async () => {
    let done = false;
    await deliverAfterResponse(async () => {
      await Promise.resolve();
      done = true;
    });
    expect(done).toBe(true);
  });

  test("work that throws is logged, never thrown", async () => {
    await deliverAfterResponse(async () => {
      throw new Error("boom");
    });
    expect(logged).toHaveLength(1);
  });
});
