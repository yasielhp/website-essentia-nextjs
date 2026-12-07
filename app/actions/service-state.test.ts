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
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  argsOf,
  chainDb,
  filters,
  has,
  type Query,
} from "@/lib/campaigns/fake-db";
import type {
  ServiceStateInput,
  ServiceStateSaveError,
} from "@/lib/services/save-state";
import { SERVICE_STATES_CACHE_TAG } from "@/lib/services/state";
import { TIER_PRICES_CACHE_TAG } from "@/lib/treatments/prices";

/**
 * `setServiceState` run for real, with the session check, the database and
 * Next's cache replaced. The two switches decide whether a service is on the
 * website and whether it can be booked there, so what is under test is WHO may
 * press one (administrators, through the server), WHAT may be written (one
 * switch of one of the three services, and no other column), that the site is
 * told at once and only when something may have been written, and that it
 * always answers.
 *
 * That this is the ONLY way `service_settings` is written is held, from the
 * source, by `session-types.test.ts`.
 *
 * Modules are put back afterwards: `mock.module` is process-wide.
 */

type Answer = {
  data: unknown;
  error: { message: string; code?: string } | null;
};

let role: string | null = "admin";
let authHangs = false;
let authThrows: Error | null = null;
let asked: { token: unknown; allowed: unknown }[] = [];
let dropped: string[] = [];
let cacheFails: string[] = [];
let log: Query[] = [];
let clients = 0;
/** What the database answers; `undefined` is the happy path. */
let answer: () => Answer | Promise<Answer> | undefined;

const real = {
  cache: { ...(await import("next/cache")) },
  guard: { ...(await import("@/lib/auth-guard")) },
  admin: { ...(await import("@/lib/insforge-admin")) },
};

let setServiceState: typeof import("@/actions/service-state").setServiceState;
let saveServiceStateCore: typeof import("@/lib/services/save-state").saveServiceStateCore;
let DEADLINE: number;

beforeAll(async () => {
  mock.module("next/cache", () => ({
    ...real.cache,
    updateTag: (tag: string) => {
      if (cacheFails.includes(tag)) throw new Error("no cache here");
      dropped.push(tag);
    },
  }));
  mock.module("@/lib/auth-guard", () => ({
    ...real.guard,
    requireRole: async (token: unknown, allowed: string[]) => {
      asked.push({ token, allowed });
      if (authHangs) await new Promise(() => {});
      if (authThrows) throw authThrows;
      if (!token || !role) {
        throw new real.guard.AuthError("Authentication required", 401);
      }
      if (!allowed.includes(role)) {
        throw new real.guard.AuthError("Insufficient permissions", 403);
      }
      return { userId: "u1", email: null, verifiedEmail: null, role };
    },
  }));
  mock.module("@/lib/insforge-admin", () => ({
    ...real.admin,
    getAdminClient: () => {
      clients += 1;
      const made = chainDb(async () => {
        const custom = await answer();
        return custom ?? { data: [{ id: "manual-therapies" }], error: null };
      });
      log = made.log;
      return { database: made.db };
    },
  }));
  ({ setServiceState } = await import("@/actions/service-state"));
  ({ saveServiceStateCore, SERVICE_STATE_SAVE_DEADLINE_MS: DEADLINE } =
    await import("@/lib/services/save-state"));
});

afterAll(() => {
  mock.module("next/cache", () => real.cache);
  mock.module("@/lib/auth-guard", () => real.guard);
  mock.module("@/lib/insforge-admin", () => real.admin);
});

beforeEach(() => {
  role = "admin";
  authHangs = false;
  authThrows = null;
  asked = [];
  dropped = [];
  cacheFails = [];
  log = [];
  clients = 0;
  answer = () => undefined;
});

/** Exactly what a switch of the screen sends. */
const press = (over: Partial<ServiceStateInput> = {}): ServiceStateInput => ({
  serviceId: "manual-therapies",
  field: "active",
  value: false,
  ...over,
});

const sneak = (extra: Record<string, unknown>) =>
  ({ ...press(), ...extra }) as unknown as ServiceStateInput;

const BOTH_TAGS = [SERVICE_STATES_CACHE_TAG, TIER_PRICES_CACHE_TAG];

describe("setServiceState", () => {
  test("an administrator switches «Se puede reservar» off: that one column of that one service, with the service key", async () => {
    const before = Date.now();
    expect(await setServiceState("token", press())).toEqual({ ok: true });
    expect(asked).toEqual([
      { token: "token", allowed: real.guard.ADMIN_ROLES },
    ]);
    expect(log).toHaveLength(1);
    const write = log[0]!;
    expect(write.table).toBe("service_settings");
    expect(has(write.chain, "update")).toBe(true);
    const patch = argsOf(write.chain, "update")?.[0] as Record<string, unknown>;
    expect(Object.keys(patch).sort()).toEqual(["active", "updated_at"]);
    expect(patch.active).toBe(false);
    // When, as the code writes every instant: an ISO string, of now.
    expect(patch.updated_at).toBe(
      new Date(patch.updated_at as string).toISOString(),
    );
    expect(Date.parse(patch.updated_at as string)).toBeGreaterThanOrEqual(
      before,
    );
    expect(filters(write.chain)).toEqual({ id: "manual-therapies" });
  });

  test("«Se ve en la web» is the other column, and nothing of the first is sent with it", async () => {
    expect(
      await setServiceState(
        "token",
        press({
          serviceId: "intravenous-therapy",
          field: "visible",
          value: true,
        }),
      ),
    ).toEqual({ ok: true });
    const patch = argsOf(log[0]!.chain, "update")?.[0] as Record<
      string,
      unknown
    >;
    expect(Object.keys(patch).sort()).toEqual(["updated_at", "visible"]);
    expect(patch.visible).toBe(true);
    expect(filters(log[0]!.chain)).toEqual({ id: "intravenous-therapy" });
  });

  test("one write, and it is an update: nothing is created, deleted or read first", async () => {
    await setServiceState("token", press());
    expect(log).toHaveLength(1);
    for (const other of ["insert", "upsert", "delete"]) {
      expect(has(log[0]!.chain, other)).toBe(false);
    }
  });

  test("the site is told at once: both tags are dropped after the write", async () => {
    await setServiceState("token", press());
    expect(dropped).toEqual(BOTH_TAGS);
    expect(BOTH_TAGS).toEqual(["service-states", "tier-prices"]);
  });

  test("a cache that cannot be dropped does not undo the save, and one tag that fails does not keep the other", async () => {
    cacheFails = [SERVICE_STATES_CACHE_TAG];
    expect(await setServiceState("token", press())).toEqual({ ok: true });
    expect(dropped).toEqual([TIER_PRICES_CACHE_TAG]);

    dropped = [];
    cacheFails = [TIER_PRICES_CACHE_TAG];
    expect(await setServiceState("token", press())).toEqual({ ok: true });
    expect(dropped).toEqual([SERVICE_STATES_CACHE_TAG]);

    dropped = [];
    cacheFails = BOTH_TAGS;
    expect(await setServiceState("token", press())).toEqual({ ok: true });
    expect(dropped).toEqual([]);
  });
});

describe("who may press a switch", () => {
  const others: [string, string | null][] = [
    ["staff", "staff"],
    ["a partner", "partner"],
    ["a client with an account", "client"],
    ["a contact", "contact"],
    ["nobody (no profile behind the token)", null],
  ];
  test.each(others)(
    "%s cannot: nothing is written, no client is made and the site is not told",
    async (_who, as) => {
      role = as;
      expect(await setServiceState("token", press())).toEqual({
        ok: false,
        error: "forbidden",
      });
      expect(log).toHaveLength(0);
      expect(clients).toBe(0);
      expect(dropped).toEqual([]);
    },
  );

  test("no token at all is refused the same way", async () => {
    expect(await setServiceState(null, press())).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(log).toHaveLength(0);
    expect(dropped).toEqual([]);
  });

  test("who is asking is checked BEFORE what is sent is looked at", async () => {
    role = "staff";
    expect(
      await setServiceState("token", sneak({ serviceId: "made-up" })),
    ).toEqual({ ok: false, error: "forbidden" });
    expect(asked).toHaveLength(1);
  });

  test("a session check that breaks is a failure, not a pass", async () => {
    const loud = spyOn(console, "error").mockImplementation(() => {});
    authThrows = new Error("auth server unreachable");
    const result = await setServiceState("token", press());
    loud.mockRestore();
    expect(result).toEqual({ ok: false, error: "failed" });
    expect(log).toHaveLength(0);
    expect(dropped).toEqual([]);
  });
});

describe("what may be sent", () => {
  test.each([
    ["the name of the service", { title: "Free massages" }],
    ["a price", { price_eur: 1 }],
    ["both switches at once", { active: false, visible: false }],
    ["its id as a column", { id: "facial-therapies" }],
    ["when it was changed", { updated_at: "2020-01-01T00:00:00.000Z" }],
    ["a deadline", { deadlineMs: 1 }],
  ])(
    "a key the screen does not send is refused whole: %s",
    async (_n, extra) => {
      expect(await setServiceState("token", sneak(extra))).toEqual({
        ok: false,
        error: "invalid",
      });
      expect(log).toHaveLength(0);
      expect(dropped).toEqual([]);
    },
  );

  test.each([
    ["a 'coming soon' service", { serviceId: "red-light-therapy" }],
    ["a service that does not exist", { serviceId: "made-up" }],
    ["no service", { serviceId: "" }],
    ["a service with something after it", { serviceId: "manual-therapies " }],
    ["a column that is not a switch", { field: "title" }],
    ["the price column", { field: "price_eur" }],
    ["a yes in text", { value: "true" }],
    ["a number", { value: 1 }],
    ["nothing", { value: null }],
    ["a missing value", { value: undefined }],
  ])("%s is refused, and nothing is written", async (_name, extra) => {
    expect(await setServiceState("token", sneak(extra))).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(log).toHaveLength(0);
    expect(dropped).toEqual([]);
  });

  test("what is not a switch at all is refused without a crash", async () => {
    for (const input of [null, undefined, "active=false", 7, [], {}]) {
      expect(
        await setServiceState("token", input as unknown as ServiceStateInput),
      ).toEqual({ ok: false, error: "invalid" });
    }
    expect(log).toHaveLength(0);
  });

  test("each of the three services, each switch, on and off, is taken", async () => {
    for (const serviceId of [
      "manual-therapies",
      "facial-therapies",
      "intravenous-therapy",
    ] as const) {
      for (const field of ["active", "visible"] as const) {
        for (const value of [true, false]) {
          expect(
            await setServiceState("token", { serviceId, field, value }),
          ).toEqual({ ok: true });
          expect(filters(log[0]!.chain)).toEqual({ id: serviceId });
          expect(
            (argsOf(log[0]!.chain, "update")?.[0] as Record<string, unknown>)[
              field
            ],
          ).toBe(value);
        }
      }
    }
  });
});

describe("when the database does not take it", () => {
  test("a service with no row is said to be gone, and the site is not told", async () => {
    answer = () => ({ data: [], error: null });
    expect(await setServiceState("token", press())).toEqual({
      ok: false,
      error: "not_found",
    });
    expect(dropped).toEqual([]);
  });

  test("the database's own words stay in the log, not in the answer", async () => {
    const loud = spyOn(console, "error").mockImplementation(() => {});
    answer = () => ({
      data: null,
      error: {
        message: 'permission denied for table "service_settings"',
        code: "42501",
      },
    });
    const result = await setServiceState("token", press());
    const logged = JSON.stringify(loud.mock.calls);
    loud.mockRestore();
    expect(result).toEqual({ ok: false, error: "failed" });
    expect(JSON.stringify(result)).not.toContain("permission");
    expect(logged).toContain("permission denied");
    expect(dropped).toEqual([]);
  });

  test("a database without the new column yet answers 'could not save' for «Se ve en la web»", async () => {
    const loud = spyOn(console, "error").mockImplementation(() => {});
    answer = () => ({
      data: null,
      error: {
        message:
          "Could not find the 'visible' column of 'service_settings' in the schema cache",
        code: "PGRST204",
      },
    });
    const result = await setServiceState(
      "token",
      press({ field: "visible", value: false }),
    );
    loud.mockRestore();
    expect(result).toEqual({ ok: false, error: "failed" });
    expect(dropped).toEqual([]);
  });

  test("a client that throws is an answer too, never an exception in the screen", async () => {
    const loud = spyOn(console, "error").mockImplementation(() => {});
    answer = () => {
      throw new Error("socket hang up");
    };
    const result = await setServiceState("token", press());
    loud.mockRestore();
    expect(result).toEqual({ ok: false, error: "failed" });
    expect(dropped).toEqual([]);
  });
});

describe("it always answers", () => {
  const never = () => new Promise<Answer>(() => {});

  test("the limit is eight seconds, and the server's: not an argument of the action", () => {
    expect(DEADLINE).toBe(8_000);
    // Every argument of an action comes from the browser.
    expect(setServiceState.length).toBe(2);
  });

  test("a database that never answers is 'no answer in time', within the limit, and it may have been written", async () => {
    const loud = spyOn(console, "error").mockImplementation(() => {});
    answer = never;
    const started = Date.now();
    const result = await saveServiceStateCore("token", press(), {
      deadlineMs: 40,
    });
    loud.mockRestore();
    expect(Date.now() - started).toBeLessThan(1_000);
    // The write was begun and may land: the site is told, to be safe.
    expect(result).toEqual({
      reply: { ok: false, error: "timeout" },
      written: true,
    });
  });

  test("a session check that never answers is the same, and nothing was written", async () => {
    const loud = spyOn(console, "error").mockImplementation(() => {});
    authHangs = true;
    const result = await saveServiceStateCore("token", press(), {
      deadlineMs: 40,
    });
    loud.mockRestore();
    expect(result).toEqual({
      reply: { ok: false, error: "timeout" },
      written: false,
    });
    expect(log).toHaveLength(0);
  });

  test("what the core says was written is what the core knows", async () => {
    const outcomes: [
      string,
      () => void,
      ServiceStateSaveError | null,
      boolean,
    ][] = [
      ["saved", () => {}, null, true],
      ["refused by role", () => (role = "staff"), "forbidden", false],
      [
        "no such row",
        () => (answer = () => ({ data: [], error: null })),
        "not_found",
        false,
      ],
      [
        "a database error",
        () => (answer = () => ({ data: null, error: { message: "x" } })),
        "failed",
        false,
      ],
    ];
    const loud = spyOn(console, "error").mockImplementation(() => {});
    for (const [, arrange, error, written] of outcomes) {
      role = "admin";
      answer = () => undefined;
      arrange();
      expect(await saveServiceStateCore("token", press())).toEqual({
        reply: error ? { ok: false, error } : { ok: true },
        written,
      });
    }
    loud.mockRestore();
    expect(await saveServiceStateCore("token", sneak({ extra: 1 }))).toEqual({
      reply: { ok: false, error: "invalid" },
      written: false,
    });
  });
});

describe("the action tells the site only when something may have been written", () => {
  test("a refusal, a bad input, a missing row and a database error drop nothing", async () => {
    const loud = spyOn(console, "error").mockImplementation(() => {});
    role = "staff";
    await setServiceState("token", press());
    role = "admin";
    await setServiceState("token", sneak({ field: "title" }));
    answer = () => ({ data: [], error: null });
    await setServiceState("token", press());
    answer = () => ({ data: null, error: { message: "x" } });
    await setServiceState("token", press());
    loud.mockRestore();
    expect(dropped).toEqual([]);
  });

  test("read from the source: both tags, each in its own try, after the write and only `if (written)`", () => {
    const source = readFileSync(
      join(import.meta.dir, "service-state.ts"),
      "utf8",
    );
    expect(/^\s*["']use server["']/m.test(source)).toBe(true);
    const write = source.indexOf("saveServiceStateCore(accessToken, input)");
    const refresh = source.indexOf("if (written) refreshSite();", write);
    expect(write).toBeGreaterThan(-1);
    expect(refresh).toBeGreaterThan(write);
    const body = source.slice(
      source.indexOf("function refreshSite"),
      source.indexOf("export async function setServiceState"),
    );
    expect(body.match(/\btry\s*\{/g)).toHaveLength(2);
    expect(body).toContain("updateTag(SERVICE_STATES_CACHE_TAG);");
    expect(body).toContain("updateTag(TIER_PRICES_CACHE_TAG);");
    // `updateTag`, which expires the tag at once in a Server Action.
    expect(source).not.toMatch(/revalidateTag\s*\(/);
    expect(source).toContain('import { updateTag } from "next/cache";');
    // A `"use server"` module exports async functions and nothing else.
    const exported = [...source.matchAll(/^export\s+(.+)$/gm)].map((m) => m[1]);
    expect(exported).toHaveLength(1);
    expect(exported[0]).toMatch(/^async function setServiceState\(/);
  });
});
