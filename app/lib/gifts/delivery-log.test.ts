import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";
import { giftsDb, paidGift, type GiftDb } from "./fake-gifts-db";

/**
 * What the REAL mailer prints when Resend says no. The other tests replace the
 * mailer, so they cannot see this: the single-email sender
 * (`sendEmail`) logs "Failed to send to <address>" (masked since 2026-12-09,
 * `a***@domain`, but still more than nothing), and the address of a
 * gift's recipient is a stranger's, given by somebody else. The delivery goes
 * through `sendEmailBatch`, which logs only what Resend said; this test stubs
 * the `resend` package itself, forces every kind of failure and reads
 * everything the process printed.
 */

const real = {
  admin: { ...(await import("@/lib/insforge-admin")) },
  resend: { ...(await import("resend")) },
};
const ENV_KEY = process.env.RESEND_API_KEY;

type Answer = "refused" | "no_answer" | "throws" | "ok";
let answer: Answer = "ok";
let attempts = 0;
let current: ReturnType<typeof giftsDb>;
let sendCard: typeof import("./delivery").sendCard;
let sendReceipt: typeof import("./delivery").sendReceipt;

beforeAll(async () => {
  process.env.RESEND_API_KEY = "re_test";
  mock.module("@/lib/insforge-admin", () => ({
    getAdminClient: () => ({ database: current.db as GiftDb }),
  }));
  class FakeResend {
    emails = {
      // The single sender: if anything used it, an address would be logged.
      send: async () => {
        attempts += 1;
        return {
          data: null,
          error: {
            name: "validation_error",
            message: "The `to` field is invalid",
            statusCode: 422,
          },
        };
      },
    };
    batch = {
      send: async () => {
        attempts += 1;
        if (answer === "throws") throw new Error("socket hang up");
        if (answer === "refused") {
          return {
            data: null,
            error: {
              name: "validation_error",
              message: "The `to` field is invalid",
              statusCode: 422,
            },
          };
        }
        if (answer === "no_answer") {
          return {
            data: null,
            error: {
              name: "application_error",
              message: "Unable to fetch data",
              statusCode: null,
            },
          };
        }
        return { data: { data: [{ id: "email-1" }] }, error: null };
      },
    };
  }
  mock.module("resend", () => ({ ...real.resend, Resend: FakeResend }));
  ({ sendCard, sendReceipt } = await import("./delivery"));
});

afterAll(() => {
  mock.module("@/lib/insforge-admin", () => real.admin);
  mock.module("resend", () => real.resend);
  if (ENV_KEY === undefined) delete process.env.RESEND_API_KEY;
  else process.env.RESEND_API_KEY = ENV_KEY;
});

beforeEach(() => {
  answer = "ok";
  attempts = 0;
  current = giftsDb([paidGift({ receipt_claimed_at: null })]);
});

const PERSONAL = [
  "Ana",
  "Remitente",
  "Lucía",
  "Destinataria",
  "example.test",
  "cariño",
  "ESS-ABCDEFGH",
];

/** Everything printed while `run` runs, as one string. */
async function printed(run: () => Promise<unknown>): Promise<string> {
  const spies = (["error", "warn", "log", "info", "debug"] as const).map(
    (level) => spyOn(console, level).mockImplementation(() => {}),
  );
  try {
    await run();
    return JSON.stringify(spies.flatMap((spy) => spy.mock.calls));
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
}

describe("what the delivery prints when the mail fails", () => {
  for (const failure of ["refused", "no_answer", "throws"] as const) {
    test(`${failure}: the card's and the receipt's logs hold no name, address, dedication or code`, async () => {
      answer = failure;
      const row = current.rows[0] as never;
      const log = await printed(async () => {
        await sendCard(current.db as GiftDb, row);
        current.rows[0]!.delivery_claimed_at = null;
        await sendReceipt(current.db as GiftDb, row);
      });
      expect(attempts).toBeGreaterThan(0);
      // It did print something (the failure is not silent)...
      expect(log.length).toBeGreaterThan(10);
      // ...and none of it is about the people.
      for (const personal of PERSONAL) {
        expect(log).not.toContain(personal);
      }
    });
  }

  test("a refusal gives the stamp back; no answer and a throw keep it", async () => {
    const row = () => ({ ...current.rows[0]! }) as never;
    answer = "refused";
    await printed(() => sendCard(current.db as GiftDb, row()));
    expect(current.rows[0]!.delivery_claimed_at).toBeNull();

    answer = "no_answer";
    await printed(() => sendCard(current.db as GiftDb, row()));
    expect(current.rows[0]!.delivery_claimed_at).not.toBeNull();

    current.rows[0]!.delivery_claimed_at = null;
    answer = "throws";
    await printed(() => sendCard(current.db as GiftDb, row()));
    expect(current.rows[0]!.delivery_claimed_at).not.toBeNull();
  });

  test("a success sends through the batch sender and marks the card delivered", async () => {
    const outcome = await sendCard(
      current.db as GiftDb,
      { ...current.rows[0]! } as never,
    );
    expect(outcome).toBe("sent");
    expect(current.rows[0]!.status).toBe("delivered");
  });
});
