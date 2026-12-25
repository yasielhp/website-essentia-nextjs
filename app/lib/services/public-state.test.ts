import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import {
  ALL_SERVICES_ON,
  SERVICE_STATES_CACHE_TAG,
} from "@/lib/services/state";
import { TIER_PRICES_CACHE_TAG } from "@/lib/treatments/prices";

/**
 * The cached read the whole public site shares, run for real with Next's cache
 * and the database replaced. What is under test is the part that is not the
 * read itself (`read-state.test.ts`): for how long an answer is kept and under
 * which tag, that it is the SERVICE key's client that reads (the public key
 * sees only the bookable rows), that a failure is never kept as "all on", and
 * that it never throws at a page.
 *
 * Both modules are put back afterwards (`mock.module` is process-wide).
 */

type Kept = {
  read: () => Promise<unknown>;
  keyParts: string[];
  options: { revalidate?: number; tags?: string[] };
};

type Row = { id: string; active: boolean; visible?: boolean };

let kept: Kept | null = null;
/** Every call that reached the cache, by its arguments. */
let cached: unknown[][] = [];
let rows: Row[] = [];
/** The session types' switches; none at all changes nothing. */
let sessions: { service_id: string; active: boolean; bookable: boolean }[] = [];
let failing: "error" | "throw" | "no-client" | null = null;
let hasColumn = true;
let reads: string[] = [];
let clientsMade = 0;

const database = {
  from: (table: string) => {
    let columns = "";
    const chain = {
      select: (wanted: string) => {
        columns = wanted;
        return chain;
      },
      in: (_name: string, ids: string[]) => {
        reads.push(`${table}: ${columns}`);
        if (table === "service_tiers" && failing === null) {
          return Promise.resolve({ data: sessions, error: null });
        }
        if (failing === "throw") return Promise.reject(new Error("boom"));
        if (failing === "error") {
          return Promise.resolve({ data: null, error: { message: "boom" } });
        }
        if (/\bvisible\b/.test(columns) && !hasColumn) {
          return Promise.resolve({
            data: null,
            error: {
              code: "42703",
              message: "column service_settings.visible does not exist",
            },
          });
        }
        return Promise.resolve({
          data: rows.filter((row) => ids.includes(row.id)),
          error: null,
        });
      },
    };
    return chain;
  },
};

const real = {
  cache: { ...(await import("next/cache")) },
  admin: { ...(await import("@/lib/insforge-admin")) },
};

let state: typeof import("@/lib/services/public-state");

beforeAll(async () => {
  mock.module("next/cache", () => ({
    ...real.cache,
    // Keeps nothing: every call reads. What it is asked to keep is recorded.
    unstable_cache: (
      read: Kept["read"],
      keyParts: string[],
      options: Kept["options"],
    ) => {
      kept = { read, keyParts, options };
      return (...args: unknown[]) => {
        cached.push(args);
        return read();
      };
    },
  }));
  mock.module("@/lib/insforge-admin", () => ({
    ...real.admin,
    getAdminClient: () => {
      clientsMade += 1;
      // An environment without the key: the real getter throws.
      if (failing === "no-client") throw new Error("no service key");
      return { database };
    },
  }));
  state = await import("@/lib/services/public-state");
});

afterAll(() => {
  mock.module("next/cache", () => real.cache);
  mock.module("@/lib/insforge-admin", () => real.admin);
});

beforeEach(() => {
  rows = [
    { id: "manual-therapies", active: true, visible: true },
    { id: "facial-therapies", active: false, visible: true },
    { id: "intravenous-therapy", active: true, visible: false },
  ];
  sessions = [];
  failing = null;
  hasColumn = true;
  reads = [];
  cached = [];
  clientsMade = 0;
});

describe("listServiceStates", () => {
  test("answers with what the read found: on, not bookable, hidden", async () => {
    expect(await state.listServiceStates()).toEqual({
      "manual-therapies": { active: true, visible: true },
      "facial-therapies": { active: false, visible: true },
      "intravenous-therapy": { active: true, visible: false },
    });
    expect(reads.sort()).toEqual([
      "service_settings: id, active, visible",
      "service_tiers: service_id, active, bookable",
    ]);
  });

  test("and with what the switches of its session types say", async () => {
    rows = [];
    sessions = [
      { service_id: "manual-therapies", active: true, bookable: false },
      { service_id: "facial-therapies", active: false, bookable: true },
      { service_id: "intravenous-therapy", active: true, bookable: true },
    ];
    expect(await state.publicServiceState("manual-therapies")).toEqual({
      shown: true,
      offered: false,
    });
    expect(await state.isServiceShown("facial-therapies")).toBe(false);
    expect(await state.isServiceOffered("intravenous-therapy")).toBe(true);
  });

  test("it is the service key's client that reads, made when the read runs", async () => {
    expect(clientsMade).toBe(0);
    await state.listServiceStates();
    expect(clientsMade).toBe(1);
  });

  test("an answer is kept for five minutes, under a tag that can be dropped", () => {
    expect(state.SERVICE_STATES_REVALIDATE_SECONDS).toBe(300);
    expect(kept?.options).toEqual({
      revalidate: 300,
      // The second is the one a session type's save drops.
      tags: [SERVICE_STATES_CACHE_TAG, TIER_PRICES_CACHE_TAG],
    });
    expect(kept?.keyParts).toEqual(["service-states", "snapshot", "v2"]);
    expect(SERVICE_STATES_CACHE_TAG).toBe("service-states");
  });

  test("one entry for the whole site: the cache is asked with no argument", async () => {
    await state.listServiceStates();
    await state.isServiceShown("manual-therapies");
    await state.isServiceOffered("facial-therapies");
    expect(cached).toEqual([[], [], []]);
  });

  test("a service with no row is shown and offered", async () => {
    rows = [{ id: "facial-therapies", active: false, visible: false }];
    expect(await state.listServiceStates()).toEqual({
      ...ALL_SERVICES_ON,
      "facial-therapies": { active: false, visible: false },
    });
  });

  test("a database without the column yet: asked again without it, every service shown", async () => {
    hasColumn = false;
    rows = [
      { id: "manual-therapies", active: true },
      { id: "facial-therapies", active: false },
      { id: "intravenous-therapy", active: true },
    ];
    expect(await state.listServiceStates()).toEqual({
      "manual-therapies": { active: true, visible: true },
      "facial-therapies": { active: false, visible: true },
      "intravenous-therapy": { active: true, visible: true },
    });
    expect(reads.filter((r) => r.startsWith("service_settings"))).toEqual([
      "service_settings: id, active, visible",
      "service_settings: id, active",
    ]);
  });

  test("a read that fails hides nothing and blocks nothing, and is never an exception", async () => {
    for (const how of ["error", "throw", "no-client"] as const) {
      failing = how;
      expect(await state.listServiceStates()).toEqual(ALL_SERVICES_ON);
      expect(await state.isServiceShown("intravenous-therapy")).toBe(true);
      expect(await state.isServiceOffered("facial-therapies")).toBe(true);
    }
  });

  test("and the failure is not what gets kept: inside the cache it is an error, so nothing is stored", async () => {
    for (const how of ["error", "throw", "no-client"] as const) {
      failing = how;
      await expect(kept!.read()).rejects.toThrow();
    }
  });
});

describe("the one-line answers the pages ask", () => {
  test("shown is «Se ve en la web»; offered needs both switches", async () => {
    expect(await state.publicServiceState("manual-therapies")).toEqual({
      shown: true,
      offered: true,
    });
    expect(await state.publicServiceState("facial-therapies")).toEqual({
      shown: true,
      offered: false,
    });
    expect(await state.publicServiceState("intravenous-therapy")).toEqual({
      shown: false,
      offered: false,
    });
    expect(await state.isServiceShown("facial-therapies")).toBe(true);
    expect(await state.isServiceOffered("facial-therapies")).toBe(false);
    expect(await state.isServiceShown("intravenous-therapy")).toBe(false);
  });

  test("a service off the web cannot be booked from it, whatever «Se puede reservar» says", async () => {
    rows = [{ id: "manual-therapies", active: true, visible: false }];
    expect(await state.isServiceOffered("manual-therapies")).toBe(false);
  });

  test("anything that is not one of the three is neither, and nothing is read", async () => {
    for (const other of ["red-light-therapy", "", "made-up"]) {
      expect(await state.publicServiceState(other)).toEqual({
        shown: false,
        offered: false,
      });
    }
    expect(reads).toEqual([]);
    expect(cached).toEqual([]);
  });
});
