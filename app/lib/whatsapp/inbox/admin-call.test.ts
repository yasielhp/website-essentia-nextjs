import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";
import { adminHarness, ADMIN_ID } from "./admin-harness";

/**
 * The inbox's door, run for real with the session check and the database
 * client replaced: who may pass (administrators, and nobody else, before
 * anything is made), the one clock, the deadline, and what a failure says.
 */

const harness = adminHarness();
const { state } = harness;
let asInboxAdmin: typeof import("./admin-call").asInboxAdmin;
let quiet: ReturnType<typeof spyOn>;

beforeAll(async () => {
  await harness.install();
  ({ asInboxAdmin } = await import("./admin-call"));
});

afterAll(() => harness.restore());

beforeEach(() => {
  harness.reset();
  state.database = { from: () => ({}) };
  state.storage = { from: () => ({}) };
  quiet?.mockRestore();
  quiet = spyOn(console, "error").mockImplementation(() => {});
});

describe("who may pass", () => {
  test("an administrator gets the call, with the database, the storage and her own id", async () => {
    const run = await asInboxAdmin("token", 1_000, "t", async (call) => ({
      id: call.admin.userId,
      db: call.db === state.database,
      storage: call.storage === state.storage,
    }));
    expect(run).toEqual({
      done: true,
      value: { id: ADMIN_ID, db: true, storage: true },
      wrote: false,
    });
    expect(state.asked).toEqual([{ token: "token", allowed: ["admin"] }]);
  });

  test("staff, a partner, a client, no session and no token are all the same answer, and nothing is made or run", async () => {
    for (const role of ["staff", "partner", "client", null]) {
      harness.reset();
      state.role = role;
      let ran = false;
      const run = await asInboxAdmin("token", 1_000, "t", async () => {
        ran = true;
        return 1;
      });
      expect(run).toEqual({ done: false, error: "forbidden", wrote: false });
      expect(ran).toBe(false);
      // The client of the service key is not even made for a stranger.
      expect(state.clientMade).toBe(false);
    }
    harness.reset();
    const none = await asInboxAdmin(null, 1_000, "t", async () => 1);
    expect(none).toEqual({ done: false, error: "forbidden", wrote: false });
    expect(state.clientMade).toBe(false);
  });
});

describe("one clock", () => {
  test("the instant of the call is read once and is the same for the whole call", async () => {
    let reads = 0;
    const clock = () => {
      reads += 1;
      return new Date("2026-12-07T10:00:00.000Z");
    };
    const run = await asInboxAdmin(
      "token",
      1_000,
      "t",
      async (call) => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        return call.now.toISOString();
      },
      clock,
    );
    expect(run).toMatchObject({
      done: true,
      value: "2026-12-07T10:00:00.000Z",
    });
    expect(reads).toBe(1);
  });

  test("it is taken after the session check, not before", async () => {
    const order: string[] = [];
    await asInboxAdmin(
      "token",
      1_000,
      "t",
      async () => 1,
      () => {
        order.push(`clock after ${state.asked.length} check(s)`);
        return new Date();
      },
    );
    expect(order).toEqual(["clock after 1 check(s)"]);
  });
});

describe("the deadline", () => {
  test("a session check that never answers is a timeout", async () => {
    state.authHangs = true;
    const started = Date.now();
    const run = await asInboxAdmin("token", 30, "t", async () => 1);
    expect(run).toEqual({ done: false, error: "timeout", wrote: false });
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  test("a step that is too slow is a timeout, and nothing after it is run", async () => {
    let after = false;
    const run = await asInboxAdmin("token", 30, "t", async (call) => {
      await call.run("slow", new Promise(() => {}));
      after = true;
    });
    expect(run).toEqual({ done: false, error: "timeout", wrote: false });
    expect(after).toBe(false);
  });

  test("a write begun and not answered is reported as one that may have landed", async () => {
    const run = await asInboxAdmin("token", 30, "t", async (call) => {
      call.wrote = true;
      await call.run("write", new Promise(() => {}));
    });
    expect(run).toEqual({ done: false, error: "timeout", wrote: true });
  });
});

describe("what a failure says", () => {
  test("a database error is `failed`, logged with its detail, and the detail is not in the answer", async () => {
    const run = await asInboxAdmin("token", 1_000, "t", async (call) =>
      call.rows(
        "read",
        Promise.resolve({
          data: null,
          error: { message: 'relation "whatsapp_messages" does not exist' },
        }),
      ),
    );
    expect(run).toEqual({ done: false, error: "failed", wrote: false });
    expect(JSON.stringify(run)).not.toContain("whatsapp_messages");
    expect(JSON.stringify(quiet.mock.calls)).toContain("whatsapp_messages");
  });

  test("the log gets the code and the message of a database error, never the row it refused", async () => {
    await asInboxAdmin("token", 1_000, "t", async (call) =>
      call.rows(
        "write",
        Promise.resolve({
          data: null,
          error: {
            code: "23514",
            message: 'new row violates check constraint "x"',
            details: "Failing row contains (a, in, client, 'dolor de espalda')",
            hint: "una pista con 'dolor de espalda'",
          },
        }),
      ),
    );
    const logged = JSON.stringify(quiet.mock.calls);
    expect(logged).toContain("23514");
    expect(logged).toContain("violates check constraint");
    expect(logged).not.toContain("dolor de espalda");
  });

  test("a step that throws is `failed`", async () => {
    const run = await asInboxAdmin("token", 1_000, "t", async (call) =>
      call.run("boom", Promise.reject(new Error("socket hang up"))),
    );
    expect(run).toEqual({ done: false, error: "failed", wrote: false });
  });

  test("anything unforeseen is `failed`", async () => {
    const run = await asInboxAdmin("token", 1_000, "t", async () => {
      throw new TypeError("x is not a function");
    });
    expect(run).toEqual({ done: false, error: "failed", wrote: false });
  });

  test("`rows` answers the data of a good query", async () => {
    const run = await asInboxAdmin("token", 1_000, "t", async (call) =>
      call.rows("read", Promise.resolve({ data: [1, 2], error: null })),
    );
    expect(run).toMatchObject({ done: true, value: [1, 2] });
  });

  test("a step left behind at the deadline cannot become an unhandled rejection", async () => {
    const run = await asInboxAdmin("token", 20, "t", async (call) => {
      await call.run(
        "late",
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error("too late")), 60),
        ),
      );
    });
    expect(run).toMatchObject({ done: false, error: "timeout" });
    await new Promise((resolve) => setTimeout(resolve, 120));
  });
});
