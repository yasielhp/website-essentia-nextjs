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
 * The names behind a campaign's picked contacts. A list can hold up to 5000 ids,
 * which do not fit in the address of one request (the gateway keeps about 8 KB):
 * the read goes a hundred ids at a time and answers as one read would.
 */

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const contacts = Array.from({ length: 6000 }, (_, n) => ({
  id: uuid(n),
  first_name: `First${n}`,
  last_name: n % 2 === 0 ? `Last${n}` : null,
  email: n % 3 === 0 ? null : `c${n}@example.com`,
  preferred_language: n % 5 === 0 ? "es" : "en",
}));

let log: Query[] = [];
let failChunk: number | null = null;
let answered = 0;
let role: "admin" | null = "admin";

const real = {
  guard: { ...(await import("@/lib/auth-guard")) },
  admin: { ...(await import("@/lib/insforge-admin")) },
};
let fetchContactsByIds: typeof import("./campaigns").fetchContactsByIds;

beforeAll(async () => {
  mock.module("@/lib/auth-guard", () => ({
    ...real.guard,
    requireRole: async () => {
      if (role === null) throw new real.guard.AuthError("Forbidden", 403);
      return { userId: "a", email: "a@e.test", role };
    },
  }));
  mock.module("@/lib/insforge-admin", () => ({
    ...real.admin,
    getAdminClient: () => {
      const built = chainDb((_table, chain) => {
        const asked = (argsOf(chain, "in")?.[1] ?? []) as string[];
        const index = answered;
        answered += 1;
        if (failChunk !== null && index === failChunk) {
          return { data: null, error: { message: "boom" } };
        }
        return {
          data: contacts.filter((c) => asked.includes(c.id)),
          error: null,
        };
      });
      log = built.log;
      return { database: built.db };
    },
  }));
  ({ fetchContactsByIds } = await import("./campaigns"));
});

afterAll(() => {
  mock.module("@/lib/auth-guard", () => real.guard);
  mock.module("@/lib/insforge-admin", () => real.admin);
});

beforeEach(() => {
  log = [];
  answered = 0;
  failChunk = null;
  role = "admin";
});

const asked = (query: Query) =>
  (argsOf(query.chain, "in")?.[1] ?? []) as string[];

describe("fetchContactsByIds", () => {
  test("450 ids are 5 requests of at most 100, and every name comes back", async () => {
    const hits = await fetchContactsByIds(
      "t",
      Array.from({ length: 450 }, (_, n) => uuid(n)),
    );
    expect(log).toHaveLength(5);
    expect(log.map((q) => asked(q).length)).toEqual([100, 100, 100, 100, 50]);
    expect(hits).toHaveLength(450);
    // In the order of the ids, shaped as before.
    expect(hits[0]).toEqual({
      id: uuid(0),
      name: "First0 Last0",
      email: "",
      language: "es",
    });
    expect(hits[1]).toEqual({
      id: uuid(1),
      name: "First1",
      email: "c1@example.com",
      language: "en",
    });
  });

  test("never more than 5000 ids are asked for", async () => {
    const hits = await fetchContactsByIds(
      "t",
      Array.from({ length: 6000 }, (_, n) => uuid(n)),
    );
    expect(log).toHaveLength(50);
    expect(log.flatMap(asked)).toHaveLength(5000);
    expect(hits).toHaveLength(5000);
  });

  test("a few ids are one request, as before", async () => {
    const hits = await fetchContactsByIds("t", [uuid(7), uuid(8)]);
    expect(log).toHaveLength(1);
    expect(asked(log[0]!)).toEqual([uuid(7), uuid(8)]);
    expect(hits.map((h) => h.id)).toEqual([uuid(7), uuid(8)]);
  });

  test("no ids is no request", async () => {
    expect(await fetchContactsByIds("t", [])).toEqual([]);
    expect(log).toHaveLength(0);
  });

  test("a chunk that fails is an empty list, never the names of only some", async () => {
    failChunk = 2;
    expect(
      await fetchContactsByIds(
        "t",
        Array.from({ length: 450 }, (_, n) => uuid(n)),
      ),
    ).toEqual([]);
  });

  test("who is not an administrator reads nothing", async () => {
    role = null;
    expect(await fetchContactsByIds("t", [uuid(1)])).toEqual([]);
    expect(log).toHaveLength(0);
  });
});
