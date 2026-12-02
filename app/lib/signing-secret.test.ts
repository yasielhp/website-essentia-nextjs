import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";
import { createHmac } from "node:crypto";

/**
 * What signs the booking claim cookie and the Google Calendar OAuth state.
 *
 * Until the move to Supabase both fell back to the Insforge service key, which
 * the new environment does not set: with the two dedicated secrets unset they
 * threw, and `rememberClaim` swallowed the throw, so the public booking form
 * wrote a draft and left the visitor unable to go on, in silence. These tests
 * pin that the chain is now `own secret`, `the other purpose's secret`,
 * `SUPABASE_SERVICE_ROLE_KEY`, that a deployment with none of them fails with
 * an error that names the variables, and that the failure is reported.
 *
 * What they do NOT prove: that the production environment has the variables
 * (no test can see it), or anything about a real Next.js request. The cookie
 * is a stand-in store; the signing is the real code.
 */

const VARIABLES = [
  "BOOKING_CLAIM_SECRET",
  "OAUTH_STATE_SECRET",
  "SUPABASE_SERVICE_ROLE_KEY",
  // The name this code used to read, and must not read any more.
  "INSFORGE_SERVICE_KEY",
] as const;
const saved: Record<string, string | undefined> = {};

/** The variables given, and every other one of the four cleared. */
function setEnv(values: Partial<Record<(typeof VARIABLES)[number], string>>) {
  for (const name of VARIABLES) {
    const value = values[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
}

const BOOKING = "a-claim-secret-for-tests";
const STATE = "an-oauth-state-secret-for-tests";
const SERVICE = "a-service-role-key-for-tests";
const LEGACY = "the-old-insforge-key-for-tests";
const ID = "0b8f6c1e-2d1b-4a56-9d0e-3c1f7a9b5e21";

const hmac = (secret: string, text: string) =>
  createHmac("sha256", secret).update(text).digest("base64url");

// ---- the cookie, outside a request ------------------------------------------

const realHeaders = await import("next/headers");
type CookieCall = { name: string; value: string };
const cookieSets: CookieCall[] = [];
let outsideRequest = false;
mock.module("next/headers", () => ({
  ...realHeaders,
  cookies: async () => {
    if (outsideRequest) throw new Error("cookies() outside a request scope");
    return {
      get: () => undefined,
      set: (name: string, value: string) => {
        cookieSets.push({ name, value });
      },
    };
  },
}));

const { claimFor, claimedIds, holdsClaim, withClaim, CLAIM_COOKIE } =
  await import("@/lib/bookings/draft-claim");
const { signState, verifyState } = await import("@/lib/oauth-state");
const { rememberClaim } = await import("@/lib/bookings/visitor");
const { signingSecret, SIGNING_SECRET_VARIABLES } = await import("@/lib/env");

beforeEach(() => {
  for (const name of VARIABLES) saved[name] = process.env[name];
  cookieSets.length = 0;
  outsideRequest = false;
});
afterEach(() => {
  for (const name of VARIABLES) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
});
afterAll(() => {
  // `mock.module` is process-wide: put the real module back.
  mock.module("next/headers", () => realHeaders);
});

describe("with only the Supabase variables set", () => {
  test("a booking claim is made, checked and refused for another booking", () => {
    setEnv({ SUPABASE_SERVICE_ROLE_KEY: SERVICE });
    const claim = claimFor(ID);
    expect(claim).toBe(`${ID}.${hmac(SERVICE, `booking-claim|${ID}`)}`);
    expect(claimedIds(claim)).toEqual([ID]);
    expect(holdsClaim(claim, ID)).toBe(true);
    expect(holdsClaim(claim, ID.toUpperCase())).toBe(true);
    expect(holdsClaim(claim, "ffffffff-2d1b-4a56-9d0e-3c1f7a9b5e21")).toBe(
      false,
    );
    expect(holdsClaim(withClaim(claim, "another-id"), ID)).toBe(true);
  });

  test("an OAuth state is signed and verified, and a tampered one is refused", () => {
    setEnv({ SUPABASE_SERVICE_ROLE_KEY: SERVICE });
    const state = signState("service-42");
    expect(verifyState(state)).toBe("service-42");
    const [encoded, signature] = [
      state.slice(0, state.lastIndexOf(".")),
      state.slice(state.lastIndexOf(".") + 1),
    ];
    const payload = Buffer.from(encoded, "base64url").toString();
    expect(signature).toBe(hmac(SERVICE, payload));
    const forged = `${Buffer.from(payload.replace("service-42", "service-43")).toString("base64url")}.${signature}`;
    expect(verifyState(forged)).toBeNull();
  });

  test("the old Insforge variable is not read, even when it is the only one set", () => {
    setEnv({ INSFORGE_SERVICE_KEY: LEGACY });
    expect(() => claimFor(ID)).toThrow();
    expect(() => signState("x")).toThrow();
    // And it does not take part when a real secret is there.
    setEnv({
      SUPABASE_SERVICE_ROLE_KEY: SERVICE,
      INSFORGE_SERVICE_KEY: LEGACY,
    });
    expect(claimFor(ID)).toBe(`${ID}.${hmac(SERVICE, `booking-claim|${ID}`)}`);
  });
});

describe("with nothing to sign with", () => {
  const NAMES = [
    "BOOKING_CLAIM_SECRET",
    "OAUTH_STATE_SECRET",
    "SUPABASE_SERVICE_ROLE_KEY",
  ];

  test("claims and OAuth state fail with an error that names the variables", () => {
    setEnv({});
    for (const run of [
      () => claimFor(ID),
      () => withClaim(null, ID),
      () => signState("x"),
      () => signingSecret("booking-claim"),
      () => signingSecret("oauth-state"),
    ]) {
      let message = "";
      try {
        run();
      } catch (error) {
        message = (error as Error).message;
      }
      for (const name of NAMES) expect(message).toContain(name);
      expect(message).not.toContain("INSFORGE");
    }
  });

  test("checking a cookie that holds claims fails the same way; no cookie never needs the secret", () => {
    setEnv({ BOOKING_CLAIM_SECRET: BOOKING });
    const cookie = claimFor(ID);
    setEnv({});
    expect(() => holdsClaim(cookie, ID)).toThrow(/BOOKING_CLAIM_SECRET/);
    expect(holdsClaim(null, ID)).toBe(false);
    expect(holdsClaim(cookie, null)).toBe(false);
    expect(claimedIds(undefined)).toEqual([]);
    expect(verifyState(null)).toBeNull();
  });

  test("a variable left empty counts as not set", () => {
    process.env.BOOKING_CLAIM_SECRET = "";
    process.env.OAUTH_STATE_SECRET = "";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "";
    delete process.env.INSFORGE_SERVICE_KEY;
    expect(() => claimFor(ID)).toThrow(/BOOKING_CLAIM_SECRET/);
    expect(() => signState("x")).toThrow(/OAUTH_STATE_SECRET/);
  });

  test("the error never carries a value", () => {
    setEnv({ INSFORGE_SERVICE_KEY: LEGACY });
    let message = "";
    try {
      claimFor(ID);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).not.toContain(LEGACY);
  });
});

describe("the order of the secrets", () => {
  test("each purpose reads its own first, then the other's, then the service-role key", () => {
    expect(SIGNING_SECRET_VARIABLES["booking-claim"]).toEqual([
      "BOOKING_CLAIM_SECRET",
      "OAUTH_STATE_SECRET",
      "SUPABASE_SERVICE_ROLE_KEY",
    ]);
    expect(SIGNING_SECRET_VARIABLES["oauth-state"]).toEqual([
      "OAUTH_STATE_SECRET",
      "BOOKING_CLAIM_SECRET",
      "SUPABASE_SERVICE_ROLE_KEY",
    ]);

    setEnv({
      BOOKING_CLAIM_SECRET: BOOKING,
      OAUTH_STATE_SECRET: STATE,
      SUPABASE_SERVICE_ROLE_KEY: SERVICE,
    });
    expect(signingSecret("booking-claim")).toBe(BOOKING);
    expect(signingSecret("oauth-state")).toBe(STATE);

    // Only the other purpose's secret: it serves both.
    setEnv({ OAUTH_STATE_SECRET: STATE, SUPABASE_SERVICE_ROLE_KEY: SERVICE });
    expect(signingSecret("booking-claim")).toBe(STATE);
    setEnv({
      BOOKING_CLAIM_SECRET: BOOKING,
      SUPABASE_SERVICE_ROLE_KEY: SERVICE,
    });
    expect(signingSecret("oauth-state")).toBe(BOOKING);

    // Only the service-role key.
    setEnv({ SUPABASE_SERVICE_ROLE_KEY: SERVICE });
    expect(signingSecret("booking-claim")).toBe(SERVICE);
    expect(signingSecret("oauth-state")).toBe(SERVICE);
  });

  test("a claim and a state signed with different secrets do not check out under each other's", () => {
    setEnv({ BOOKING_CLAIM_SECRET: BOOKING, OAUTH_STATE_SECRET: STATE });
    const claim = claimFor(ID);
    const state = signState("service-42");
    expect(claimedIds(claim)).toEqual([ID]);
    expect(verifyState(state)).toBe("service-42");

    // Rotating the claim secret loses the claims, and only the claims.
    setEnv({ BOOKING_CLAIM_SECRET: "rotated", OAUTH_STATE_SECRET: STATE });
    expect(claimedIds(claim)).toEqual([]);
    expect(verifyState(state)).toBe("service-42");

    // And the other way round.
    setEnv({ BOOKING_CLAIM_SECRET: BOOKING, OAUTH_STATE_SECRET: "rotated" });
    expect(claimedIds(claim)).toEqual([ID]);
    expect(verifyState(state)).toBeNull();
  });
});

describe("rememberClaim", () => {
  const visitor = { claims: null, ip: null };

  test("sets the cookie when it can sign", async () => {
    setEnv({ BOOKING_CLAIM_SECRET: BOOKING });
    const error = spyOn(console, "error").mockImplementation(() => {});
    try {
      await rememberClaim(visitor, ID);
      expect(cookieSets).toEqual([
        {
          name: CLAIM_COOKIE,
          value: `${ID}.${hmac(BOOKING, `booking-claim|${ID}`)}`,
        },
      ]);
      expect(error).not.toHaveBeenCalled();
    } finally {
      error.mockRestore();
    }
  });

  test("reports a signing failure with the variables' names, sets no cookie and does not throw", async () => {
    setEnv({ INSFORGE_SERVICE_KEY: LEGACY });
    const error = spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(rememberClaim(visitor, ID)).resolves.toBeUndefined();
      expect(cookieSets).toEqual([]);
      expect(error).toHaveBeenCalledTimes(1);
      const logged = error.mock.calls[0]!.map(String).join(" ");
      for (const name of [
        "BOOKING_CLAIM_SECRET",
        "OAUTH_STATE_SECRET",
        "SUPABASE_SERVICE_ROLE_KEY",
      ]) {
        expect(logged).toContain(name);
      }
      expect(logged).not.toContain(LEGACY);
    } finally {
      error.mockRestore();
    }
  });

  test("outside a request there is nothing to report: the cookie has no place to go", async () => {
    setEnv({ BOOKING_CLAIM_SECRET: BOOKING });
    outsideRequest = true;
    const error = spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(rememberClaim(visitor, ID)).resolves.toBeUndefined();
      expect(cookieSets).toEqual([]);
      expect(error).not.toHaveBeenCalled();
    } finally {
      error.mockRestore();
    }
  });
});
