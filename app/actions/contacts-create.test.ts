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
import { argsOf, chainDb, type Query } from "@/lib/campaigns/fake-db";
import type { CreateContactPayload } from "@/types/contact";

/**
 * `createContact` run for real with its role check and its database replaced.
 * What is under test: it only inserts, so an address that already has a contact
 * is answered with that contact and nothing of it is written; admin and staff
 * only.
 *
 * Modules are put back afterwards: `mock.module` is process-wide.
 */

let role = "staff";
let taken = false;
let log: Query[] = [];

const real = {
  admin: { ...(await import("@/lib/insforge-admin")) },
  guard: { ...(await import("@/lib/auth-guard")) },
};

let createContact: typeof import("@/actions/contacts").createContact;
let promoteContact: typeof import("@/actions/contacts").promoteContact;

const inserted = (query: Query) => argsOf(query.chain, "insert");

beforeAll(async () => {
  mock.module("@/lib/insforge-admin", () => ({
    ...real.admin,
    getAdminClient: () => {
      const made = chainDb(async (_table, chain) => {
        if (argsOf(chain, "insert")) {
          return taken
            ? { data: null, error: { code: "23505", message: "duplicate key" } }
            : { data: { id: "new-1" }, error: null };
        }
        return { data: { id: "old-1" }, error: null };
      });
      log = made.log;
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
  ({ createContact, promoteContact } = await import("@/actions/contacts"));
});

afterAll(() => {
  mock.module("@/lib/insforge-admin", () => real.admin);
  mock.module("@/lib/auth-guard", () => real.guard);
});

beforeEach(() => {
  role = "staff";
  taken = false;
  log = [];
});

const form = (over: Partial<CreateContactPayload> = {}) => ({
  firstName: "Ana",
  lastName: "García",
  email: " Ana@Example.com ",
  phone: "600 112 233",
  gender: null,
  language: "es" as const,
  status: "client" as const,
  birthdate: "",
  newsletter: false,
  ...over,
});

const writes = () =>
  log.filter((q) =>
    ["insert", "update", "upsert"].some(
      (op) => argsOf(q.chain, op) !== undefined,
    ),
  );

describe("createContact", () => {
  test("inserts the form's row", async () => {
    expect(await createContact("t", form({ newsletter: true }))).toEqual({
      ok: true,
      id: "new-1",
    });
    expect(inserted(writes()[0]!)?.[0]).toEqual([
      expect.objectContaining({
        email: "ana@example.com",
        phone: "+34600112233",
        status: "client",
        birthdate: null,
        newsletter_subscribed: true,
        whatsapp_marketing_opted_in_at: null,
      }),
    ]);
  });

  test("an email already on file is said, and nothing else is written", async () => {
    taken = true;
    expect(await createContact("t", form({ newsletter: true }))).toEqual({
      ok: false,
      error: "exists",
      id: "old-1",
    });
    expect(writes()).toHaveLength(1);
  });

  test("not a partner's, and junk writes nothing", async () => {
    role = "partner";
    expect(await createContact("t", form())).toEqual({
      ok: false,
      error: "unauthorized",
    });
    role = "admin";
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    expect(await createContact("t", form({ email: "nope" }))).toEqual({
      ok: false,
      error: "invalid",
    });
    quiet.mockRestore();
    expect(writes()).toEqual([]);
  });
});

describe("promoteContact", () => {
  const ID = "11111111-1111-4111-8111-111111111111";

  test("writes the state and nothing else; a client is made only of a lead", async () => {
    expect(await promoteContact("t", ID, "member")).toEqual({ ok: true });
    expect(await promoteContact("t", ID, "client")).toEqual({ ok: true });
    expect(log.map((q) => argsOf(q.chain, "update"))).toEqual([
      [{ status: "client" }],
    ]);
    expect(argsOf(log[0]!.chain, "or")).toEqual([
      "status.eq.lead,status.is.null",
    ]);
  });

  test("a partner, another state and a text that is no id write nothing", async () => {
    expect(await promoteContact("t", "nope", "client")).toEqual({ ok: false });
    expect(await promoteContact("t", ID, "lead" as never)).toEqual({
      ok: false,
    });
    role = "partner";
    expect(await promoteContact("t", ID, "client")).toEqual({ ok: false });
    expect(log).toEqual([]);
  });
});
