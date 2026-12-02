import {
  afterAll,
  afterEach,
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
import { argsOf, chainDb, has, type Query } from "@/lib/campaigns/fake-db";
import { createRateLimiter } from "@/lib/campaigns/rate-limit";
import { maintenanceGate } from "@/lib/maintenance";

/**
 * `GET /api/health`: one call that says whether both keys of the database and
 * the whole path to it work. The reads are handed in for most of the tests; one
 * group runs the route with the two clients replaced, to pin which table each
 * key reads and with which filters. `mock.module` is process-wide, so the real
 * modules are put back afterwards.
 */

type Health = typeof import("@/lib/health");
type Probe = import("@/lib/health").Probe;
let health: Health;
let route: typeof import("./route");

let serviceLog: Query[] = [];
let anonLog: Query[] = [];
let serviceAnswer: unknown = {
  data: [{ id: "manual-therapies" }],
  error: null,
};
let anonAnswer: unknown = { data: [{ id: "manual-therapies" }], error: null };
let adminUsersAnswer: unknown = { data: { users: [] }, error: null };
let adminUsersCalls: unknown[] = [];

const real = {
  admin: { ...(await import("@/lib/insforge-admin")) },
  pub: { ...(await import("@/lib/insforge-public")) },
};

beforeAll(async () => {
  mock.module("@/lib/insforge-admin", () => ({
    ...real.admin,
    getAdminClient: () => {
      const built = chainDb(() => serviceAnswer);
      serviceLog = built.log;
      return {
        database: built.db,
        auth: {
          admin: {
            listUsers: async (args: unknown) => {
              adminUsersCalls.push(args);
              return adminUsersAnswer;
            },
          },
        },
      };
    },
  }));
  mock.module("@/lib/insforge-public", () => ({
    ...real.pub,
    insforgePublic: {
      get database() {
        const built = chainDb(() => anonAnswer);
        anonLog = built.log;
        return built.db;
      },
    },
  }));
  health = await import("@/lib/health");
  route = await import("./route");
});

afterAll(() => {
  mock.module("@/lib/insforge-admin", () => real.admin);
  mock.module("@/lib/insforge-public", () => real.pub);
});

/** What the route writes to the server's log: kept out of the test output. */
let logged: ReturnType<typeof spyOn<Console, "error">>;

beforeEach(() => {
  logged = spyOn(console, "error").mockImplementation(() => {});
  serviceLog = [];
  anonLog = [];
  adminUsersAnswer = { data: { users: [] }, error: null };
  adminUsersCalls = [];
  serviceAnswer = { data: [{ id: "manual-therapies" }], error: null };
  anonAnswer = { data: [{ id: "manual-therapies" }], error: null };
});

afterEach(() => {
  logged.mockRestore();
});

const good = async () => ({ data: [{ id: "x" }], error: null });
const request = (ip?: string) =>
  new Request("https://essentia.test/api/health", {
    headers: ip ? { "x-forwarded-for": ip } : {},
  });

/** The route's answer with the reads handed in and a brake of its own. */
async function ask(
  probes: Partial<Record<"service" | "anon", Probe>>,
  options: { ip?: string; deadlineMs?: number } = {},
) {
  const response = await health.answerHealth(request(options.ip), {
    probes: { service: good, anon: good, ...probes },
    brake: createRateLimiter(health.HEALTH_LIMIT),
    deadlineMs: options.deadlineMs ?? 200,
  });
  return { response, body: await response.json() };
}

describe("the answer", () => {
  test("both keys work: 200 { ok: true }, not cached", async () => {
    const { response, body } = await ask({});
    expect(response.status).toBe(200);
    expect(body).toEqual({ ok: true });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  test("the public key fails: 503 and only `anon` is named", async () => {
    const { response, body } = await ask({
      anon: async () => ({ data: null, error: { message: "Invalid API key" } }),
    });
    expect(response.status).toBe(503);
    expect(body).toEqual({ ok: false, failed: ["anon"] });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  test("the service key fails: 503 and only `service` is named", async () => {
    const { response, body } = await ask({
      service: async () => ({ data: null, error: { message: "JWT expired" } }),
    });
    expect(response.status).toBe(503);
    expect(body).toEqual({ ok: false, failed: ["service"] });
  });

  test("both fail: both are named, in that order", async () => {
    const down = async () => ({ data: null, error: { message: "down" } });
    const { response, body } = await ask({ service: down, anon: down });
    expect(response.status).toBe(503);
    expect(body).toEqual({ ok: false, failed: ["service", "anon"] });
  });

  test("no row is a failure: a closed table answers nothing, it does not raise", async () => {
    const { body } = await ask({
      anon: async () => ({ data: [], error: null }),
      service: async () => ({ data: null, error: null }),
    });
    expect(body).toEqual({ ok: false, failed: ["service", "anon"] });
  });

  test("a read that does not answer in time is a failure, and is aborted", async () => {
    let signal: AbortSignal | undefined;
    const started = Date.now();
    const { response, body } = await ask(
      {
        service: (given) => {
          signal = given;
          return new Promise(() => {});
        },
      },
      { deadlineMs: 30 },
    );
    expect(response.status).toBe(503);
    expect(body).toEqual({ ok: false, failed: ["service"] });
    expect(signal?.aborted).toBe(true);
    // The other read was not held up by it, and the call did not wait longer.
    expect(Date.now() - started).toBeLessThan(500);
  });

  test("a read that fails after its deadline is not an unhandled rejection", async () => {
    const { body } = await ask(
      {
        anon: () =>
          new Promise((_resolve, reject) =>
            setTimeout(() => reject(new Error("late")), 60),
          ),
      },
      { deadlineMs: 20 },
    );
    expect(body).toEqual({ ok: false, failed: ["anon"] });
    await new Promise((resolve) => setTimeout(resolve, 100));
  });

  test("a client that cannot be made (a missing variable) is a failure, not a crash", async () => {
    const { response, body } = await ask({
      service: () => {
        throw new Error(
          "Missing required environment variable: SUPABASE_SERVICE_ROLE_KEY",
        );
      },
      anon: () => Promise.reject(new Error("fetch failed")),
    });
    expect(response.status).toBe(503);
    expect(body).toEqual({ ok: false, failed: ["service", "anon"] });
  });

  test("the two reads run at the same time, each with its own deadline", async () => {
    const order: string[] = [];
    const slow = (name: string) => async () => {
      order.push(`${name} start`);
      await new Promise((resolve) => setTimeout(resolve, 20));
      order.push(`${name} end`);
      return { data: [{ id: 1 }], error: null };
    };
    await ask({ service: slow("service"), anon: slow("anon") });
    expect(order.slice(0, 2).sort()).toEqual(["anon start", "service start"]);
  });
});

describe("what the answer never says", () => {
  const leaks = [
    "https://abcdefgh.supabase.co/rest/v1/service_settings",
    "SUPABASE_SERVICE_ROLE_KEY",
    "eyJhbGciOiJIUzI1NiJ9.secret.signature",
    "password authentication failed for user supabase_admin",
  ];

  test("no error text, address, variable name or key in any body, whatever failed", async () => {
    const failures = [
      async () => ({ data: null, error: { message: leaks.join(" ") } }),
      async () => {
        throw new Error(leaks.join(" "));
      },
      () => {
        throw new Error(leaks.join(" "));
      },
      () => new Promise<never>(() => {}),
    ];
    for (const fail of failures) {
      const { response, body } = await ask(
        { service: fail, anon: fail },
        { deadlineMs: 20 },
      );
      const text = JSON.stringify(body);
      for (const leak of leaks) expect(text).not.toContain(leak);
      expect(Object.keys(body).sort()).toEqual(["failed", "ok"]);
      expect(body.failed).toEqual(["service", "anon"]);
      expect([...response.headers.entries()].join(" ")).not.toContain(
        "supabase",
      );
    }
  });

  test("the reason goes to the server's log instead", async () => {
    await ask({
      service: async () => ({ data: null, error: { message: "JWT expired" } }),
    });
    expect(logged).toHaveBeenCalledTimes(1);
    const line = String(logged.mock.calls[0]![0]);
    expect(line).toContain("service");
    expect(line).toContain("JWT expired");
  });

  test("the 429 says nothing either", async () => {
    const brake = createRateLimiter({ max: 1, windowMs: 60_000 });
    const deps = { probes: { service: good, anon: good }, brake };
    await health.answerHealth(request("203.0.113.9"), deps);
    const response = await health.answerHealth(request("203.0.113.9"), deps);
    expect(await response.json()).toEqual({ ok: false, error: "rate_limited" });
  });
});

describe("the brake: 30 calls a minute per caller", () => {
  test("the limit is 30 per minute", () => {
    expect(health.HEALTH_LIMIT).toEqual({ max: 30, windowMs: 60_000 });
    expect(health.HEALTH_DEADLINE_MS).toBe(3_000);
  });

  test("the 31st call of a caller is 429 with Retry-After, and nothing is read", async () => {
    let reads = 0;
    const counted = async () => {
      reads += 1;
      return { data: [{ id: 1 }], error: null };
    };
    const brake = createRateLimiter(health.HEALTH_LIMIT);
    const deps = { probes: { service: counted, anon: counted }, brake };
    for (let call = 0; call < 30; call += 1) {
      expect(
        (await health.answerHealth(request("203.0.113.9"), deps)).status,
      ).toBe(200);
    }
    const refused = await health.answerHealth(request("203.0.113.9"), deps);
    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).toBe("60");
    expect(refused.headers.get("cache-control")).toBe("no-store");
    expect(reads).toBe(60);
  });

  test("another caller is not held up by it", async () => {
    const brake = createRateLimiter({ max: 1, windowMs: 60_000 });
    const deps = { probes: { service: good, anon: good }, brake };
    expect(
      (await health.answerHealth(request("203.0.113.9"), deps)).status,
    ).toBe(200);
    expect(
      (await health.answerHealth(request("203.0.113.9"), deps)).status,
    ).toBe(429);
    expect(
      (await health.answerHealth(request("203.0.113.10"), deps)).status,
    ).toBe(200);
  });

  test("an IPv6 caller is its whole /64, and the head of x-forwarded-for is the caller", async () => {
    const brake = createRateLimiter({ max: 1, windowMs: 60_000 });
    const deps = { probes: { service: good, anon: good }, brake };
    const first = await health.answerHealth(
      request("2001:db8:1:2::1, 10.0.0.1"),
      deps,
    );
    const sameNetwork = await health.answerHealth(
      request("2001:db8:1:2:ffff::9"),
      deps,
    );
    expect(first.status).toBe(200);
    expect(sameNetwork.status).toBe(429);
  });

  test("with no address (a check from inside the host) there is nobody to count", async () => {
    const brake = createRateLimiter({ max: 1, windowMs: 60_000 });
    const deps = { probes: { service: good, anon: good }, brake };
    for (let call = 0; call < 5; call += 1) {
      expect((await health.answerHealth(request(), deps)).status).toBe(200);
    }
    expect(brake.size()).toBe(0);
  });
});

describe("the route, with the two clients replaced", () => {
  test("the service key reads one row of service_settings; the public key one ACTIVE row", async () => {
    const response = await route.GET(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });

    expect(serviceLog).toHaveLength(1);
    const service = serviceLog[0]!;
    expect(service.table).toBe("service_settings");
    expect(argsOf(service.chain, "select")).toEqual(["id"]);
    expect(argsOf(service.chain, "limit")).toEqual([1]);
    expect(has(service.chain, "eq")).toBe(false);
    expect(has(service.chain, "abortSignal")).toBe(true);

    expect(anonLog).toHaveLength(1);
    const anon = anonLog[0]!;
    expect(anon.table).toBe("service_settings");
    expect(argsOf(anon.chain, "eq")).toEqual(["active", true]);
    expect(argsOf(anon.chain, "limit")).toEqual([1]);
  });

  test("the service key also asks the auth admin list (one user), which a public key cannot", async () => {
    const response = await route.GET(request());
    expect(response.status).toBe(200);
    expect(adminUsersCalls).toEqual([{ page: 1, perPage: 1 }]);
  });

  test("a public key in the service slot reads the rows but is refused by the auth admin: service fails", async () => {
    adminUsersAnswer = {
      data: { users: [] },
      error: { message: "User not allowed", status: 403 },
    };
    const response = await route.GET(request());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      ok: false,
      failed: ["service"],
    });
  });

  test("a key the database refuses is named, and nothing else", async () => {
    serviceAnswer = {
      data: null,
      error: { message: "Invalid API key", code: "PGRST301" },
    };
    const response = await route.GET(request());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ ok: false, failed: ["service"] });
  });

  describe("a public key that is not an anon key (seen against a real stack: the service key in that slot passes every read, so the route answered 200)", () => {
    const keyOf = (role: string) =>
      `${Buffer.from('{"alg":"HS256"}').toString("base64url")}.${Buffer.from(
        JSON.stringify({ role, iss: "supabase-demo" }),
      ).toString("base64url")}.signature`;
    let saved: string | undefined;
    beforeEach(() => {
      saved = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    });
    afterEach(() => {
      if (saved === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
      else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = saved;
    });

    test("a service_role key there fails `anon` and makes NO read with it; the reason is logged without the key", async () => {
      const key = keyOf("service_role");
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = key;
      const response = await route.GET(request());
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ ok: false, failed: ["anon"] });
      expect(anonLog).toEqual([]);
      const lines = logged.mock.calls.map((call) => call.join(" ")).join("\n");
      expect(lines).toContain("NEXT_PUBLIC_SUPABASE_ANON_KEY");
      expect(lines).toContain("service_role");
      expect(lines).not.toContain(key);
    });

    test("an anon key passes, and so does a key that is not a JWT (an opaque key says nothing about itself) or is not set", async () => {
      for (const key of [keyOf("anon"), "sb_publishable_abc", "", undefined]) {
        if (key === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
        else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = key;
        anonLog = [];
        const response = await route.GET(request());
        expect({ key, status: response.status }).toEqual({ key, status: 200 });
        expect(anonLog).toHaveLength(1);
      }
    });

    test("keyRole reads the role of a JWT and nothing else", async () => {
      const { keyRole } = await import("@/lib/health-anon-probe");
      expect(keyRole(keyOf("anon"))).toBe("anon");
      expect(keyRole(keyOf("service_role"))).toBe("service_role");
      for (const key of [
        undefined,
        "",
        "opaque",
        "a.b.c",
        "a.e30.c",
        `a.${Buffer.from('{"role":5}').toString("base64url")}.c`,
      ]) {
        expect(keyRole(key)).toBeNull();
      }
    });
  });

  test("the route file exports its page config and GET, and nothing else (Next refuses more)", () => {
    const source = readFileSync(join(import.meta.dir, "route.ts"), "utf8");
    expect(
      [
        ...source.matchAll(
          /^export\s+(?:async\s+)?(?:function|const)\s+(\w+)/gm,
        ),
      ].map((m) => m[1]),
    ).toEqual(["dynamic", "GET"]);
    expect(source).toContain('export const dynamic = "force-dynamic";');
  });
});

describe("the proxy and the maintenance switch", () => {
  const proxySource = readFileSync(
    join(import.meta.dir, "..", "..", "..", "proxy.ts"),
    "utf8",
  );
  const matcher = /matcher:\s*\[\s*"([^"]+)"\s*,?\s*\]/
    .exec(proxySource)![1]!
    .replace(/\\\\/g, "\\");
  const runs = (path: string) => new RegExp(`^${matcher}$`).test(path);
  const headers = { get: () => null };

  test("the proxy runs on /api/health, so the maintenance switch still answers 503 for it", () => {
    expect(runs("/api/health")).toBe(true);
    const blocked = maintenanceGate("/api/health", headers, "1");
    expect(blocked?.status).toBe(503);
    expect(blocked?.headers.get("cache-control")).toBe("no-store");
  });

  test("with the switch off it passes; it needs no session (the refresh does nothing without cookies)", () => {
    expect(maintenanceGate("/api/health", headers, undefined)).toBeNull();
    expect(maintenanceGate("/api/health", headers, "")).toBeNull();
    // The refresh is planned from cookies only: none, nothing to exchange.
    expect(proxySource).toContain("await planSessionUpdate(");
  });
});

describe("callerOf", () => {
  test("the head of x-forwarded-for when it is plainly an address, IPv4 as it is", () => {
    expect(health.callerOf("203.0.113.9")).toBe("203.0.113.9");
    expect(health.callerOf(" 203.0.113.9 , 10.0.0.1")).toBe("203.0.113.9");
    expect(health.callerOf("::ffff:203.0.113.9")).toBe("203.0.113.9");
  });

  test("an IPv6 address is its first 64 bits, however it is written", () => {
    const key = "v6:2001:db8:1:2";
    expect(health.callerOf("2001:db8:1:2::1")).toBe(key);
    expect(health.callerOf("2001:0DB8:0001:0002:ffff:ffff:ffff:ffff")).toBe(
      key,
    );
    expect(health.callerOf("2001:db8:1:2:0:0:0:9")).toBe(key);
    expect(health.callerOf("2001:db8::1")).toBe("v6:2001:db8:0:0");
    expect(health.callerOf("::1")).toBe("v6:0:0:0:0");
  });

  test("nothing, or what is not an address, is nobody (no limit), never a key", () => {
    for (const bad of [
      null,
      undefined,
      "",
      "  ",
      "unknown",
      "999.1.1.1",
      "1.2.3",
      "1:2:3",
      "1::2::3",
      "g::1",
      `2001:db8::${"1".repeat(40)}`,
    ]) {
      expect({ bad, key: health.callerOf(bad) }).toEqual({ bad, key: null });
    }
  });
});

describe("the structure the guards of the other tests need", () => {
  const read = (...path: string[]) =>
    readFileSync(join(import.meta.dir, "..", "..", "lib", ...path), "utf8");

  test("the logic imports neither client: the two reads live in two modules of their own", () => {
    // A module that imports the public client counts as the browser's side
    // for the guards of `coupons-writes.test.ts`, and that side must not reach
    // the admin client: so no module here imports both.
    expect(read("health.ts")).not.toMatch(
      /from\s+["']@\/lib\/insforge(-admin|-public|-server)?["']/,
    );
    expect(read("health-service-probe.ts")).toContain("@/lib/insforge-admin");
    expect(read("health-service-probe.ts")).not.toContain("insforge-public");
    expect(read("health-anon-probe.ts")).toContain("@/lib/insforge-public");
    expect(read("health-anon-probe.ts")).not.toContain("insforge-admin");
  });
});
