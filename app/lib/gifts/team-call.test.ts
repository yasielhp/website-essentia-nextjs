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

/**
 * The door of the team's gift calls: who, when and what failed, with the role
 * check and the database client replaced. The database's own text must never
 * reach a log (a refused row prints the row).
 */

const real = {
  admin: { ...(await import("@/lib/insforge-admin")) },
  guard: { ...(await import("@/lib/auth-guard")) },
};

let roles: string[] = [];
let outcome: "ok" | "forbidden" | "throws" = "ok";
let asTeam: typeof import("./team-call").asTeam;

beforeAll(async () => {
  mock.module("@/lib/insforge-admin", () => ({
    getAdminClient: () => ({ database: {} }),
  }));
  mock.module("@/lib/auth-guard", () => ({
    ...real.guard,
    requireRole: async (_token: string | null, allowed: string[]) => {
      roles = allowed;
      if (outcome === "forbidden") {
        throw new real.guard.AuthError("forbidden", 403);
      }
      if (outcome === "throws") throw new Error("boom: Ana ana@example.test");
      return { userId: "u-1", role: "staff" };
    },
  }));
  ({ asTeam } = await import("./team-call"));
});

afterAll(() => {
  mock.module("@/lib/insforge-admin", () => real.admin);
  mock.module("@/lib/auth-guard", () => real.guard);
});

beforeEach(() => {
  outcome = "ok";
  roles = [];
});

describe("asTeam", () => {
  test("asks for admin and staff, and hands the work the verified member and the client", async () => {
    const run = await asTeam("t", 1000, "test", async (call) => call.team.role);
    expect(run).toEqual({ done: true, value: "staff", wrote: false });
    expect(roles).toEqual(["admin", "staff"]);
  });

  test("anybody the guard refuses is `forbidden`, and the work never runs", async () => {
    outcome = "forbidden";
    let ran = false;
    const run = await asTeam("t", 1000, "test", async () => {
      ran = true;
    });
    expect(run).toEqual({ done: false, error: "forbidden", wrote: false });
    expect(ran).toBe(false);
  });

  test("work that never answers is `timeout`, and says whether a write had begun", async () => {
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const run = await asTeam("t", 20, "test", async (call) => {
      call.wrote = true;
      await new Promise(() => {});
    });
    quiet.mockRestore();
    expect(run).toEqual({ done: false, error: "timeout", wrote: true });
  });

  test("anything that throws is `failed`, and what it said is never logged", async () => {
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const run = await asTeam("t", 1000, "test", async () => {
      throw new Error("insert refused: Ana ana@example.test");
    });
    const logged = JSON.stringify(quiet.mock.calls);
    quiet.mockRestore();
    expect(run).toEqual({ done: false, error: "failed", wrote: false });
    expect(logged).toContain("test");
    expect(logged).not.toContain("Ana");
    expect(logged).not.toContain("example.test");
  });

  test("a role check that throws something else is `failed` too, never a leak", async () => {
    outcome = "throws";
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const run = await asTeam("t", 1000, "test", async () => 1);
    const logged = JSON.stringify(quiet.mock.calls);
    quiet.mockRestore();
    expect(run).toEqual({ done: false, error: "failed", wrote: false });
    expect(logged).not.toContain("Ana");
  });
});
