import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";
import { agentHarness, TOKEN } from "./agent-harness";

/**
 * The agent's door, run for real with the session check and the database
 * replaced: what a failure writes to the log. The tables hold what an
 * administrator typed to try the agent, the team's opinions and snapshots of a
 * real contact's bookings, and the log reaches the platform's console and, as
 * breadcrumbs, the error monitor.
 */

const h = agentHarness();
let asAdmin: typeof import("./admin-call").asAdmin;
let quiet: ReturnType<typeof spyOn>;

beforeAll(async () => {
  await h.install();
  ({ asAdmin } = await import("./admin-call"));
});
afterAll(() => h.uninstall());

beforeEach(() => {
  h.reset();
  quiet?.mockRestore();
  quiet = spyOn(console, "error").mockImplementation(() => {});
});

const REFUSED = {
  code: "23514",
  message: 'new row violates check constraint "whatsapp_agent_feedback_check"',
  details:
    "Failing row contains (a, b, 'quiero cancelar mi sesión de espalda por dolor')",
  hint: "una pista con 'dolor de espalda'",
};

const logged = () => JSON.stringify(quiet.mock.calls);

describe("what a failure says", () => {
  test("the log gets the code and the message of a database error, never the row it refused", async () => {
    const run = await asAdmin(TOKEN, 1_000, "t", async (call) =>
      call.rows("write", Promise.resolve({ data: null, error: REFUSED })),
    );
    expect(run).toEqual({ done: false, error: "failed", wrote: false });
    expect(logged()).toContain("23514");
    expect(logged()).toContain("violates check constraint");
    expect(logged()).not.toContain("quiero cancelar");
    expect(logged()).not.toContain("dolor");
  });

  test("a database error that a step THREW is judged the same way", async () => {
    await asAdmin(TOKEN, 1_000, "t", async (call) =>
      call.run("write", Promise.reject(REFUSED)),
    );
    expect(logged()).toContain("23514");
    expect(logged()).not.toContain("quiero cancelar");
  });

  test("an error the work itself throws is judged the same way", async () => {
    await asAdmin(TOKEN, 1_000, "t", async () => {
      throw Object.assign(new Error("boom"), { details: REFUSED.details });
    });
    expect(logged()).toContain("boom");
    expect(logged()).not.toContain("quiero cancelar");
  });
});
