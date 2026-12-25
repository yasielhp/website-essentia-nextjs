import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import { argsOf, chainDb, type Query } from "@/lib/campaigns/fake-db";

/**
 * The subscription page's actions, run with the role check and the database
 * replaced: admin and staff only, and only the membership's own fields written.
 *
 * Modules are put back afterwards: `mock.module` is process-wide.
 */

const ID = "11111111-1111-4111-8111-111111111111";

let role = "staff";
let log: Query[] = [];

const real = {
  admin: { ...(await import("@/lib/insforge-admin")) },
  guard: { ...(await import("@/lib/auth-guard")) },
};

let actions: typeof import("@/actions/subscriptions");

beforeAll(async () => {
  mock.module("@/lib/insforge-admin", () => ({
    ...real.admin,
    getAdminClient: () => {
      const made = chainDb(async (table, chain) => {
        if (argsOf(chain, "update")) {
          log.push({ table, chain });
          return { data: [{ id: ID }], error: null };
        }
        if (table === "membership_plans") return { data: null, error: null };
        return {
          data: { plan: "premium", status: "active" },
          error: null,
        };
      });
      return { database: made.db };
    },
  }));
  mock.module("@/lib/auth-guard", () => ({
    ...real.guard,
    requireRole: async (_token: unknown, allowed: string[]) => {
      if (!allowed.includes(role)) {
        throw new real.guard.AuthError("Insufficient permissions", 403);
      }
      return { userId: "u", email: null, role };
    },
  }));
  actions = await import("@/actions/subscriptions");
});

afterAll(() => {
  mock.module("@/lib/insforge-admin", () => real.admin);
  mock.module("@/lib/auth-guard", () => real.guard);
});

beforeEach(() => {
  role = "staff";
  log = [];
});

const payload = {
  plan: "premium",
  status: "cancelled",
  startDate: "2026-01-01",
  endDate: "",
  notes: "  ",
};

describe("updateSubscription", () => {
  test("writes the membership's fields", async () => {
    expect(await actions.updateSubscription("t", ID, payload)).toEqual({
      ok: true,
    });
    expect(argsOf(log[0]!.chain, "update")?.[0]).toEqual({
      plan: "premium",
      status: "cancelled",
      start_date: "2026-01-01",
      end_date: null,
      notes: null,
    });
  });

  test("a partner reads and writes nothing", async () => {
    role = "partner";
    expect(await actions.updateSubscription("t", ID, payload)).toEqual({
      ok: false,
      error: "unauthorized",
    });
    expect(await actions.getSubscription("t", ID)).toEqual({
      ok: false,
      error: "unauthorized",
    });
    expect(log).toEqual([]);
  });

  test("an unknown plan, state or field is refused", async () => {
    for (const bad of [
      { ...payload, plan: "gold" },
      { ...payload, status: "paused" },
      { ...payload, email: "x@example.com" },
      { ...payload, startDate: "" },
    ]) {
      expect(await actions.updateSubscription("t", ID, bad)).toEqual({
        ok: false,
        error: "invalid",
      });
    }
    expect(log).toEqual([]);
  });
});
