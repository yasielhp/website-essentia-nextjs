import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { argsOf, chainDb, has, type Step } from "@/lib/campaigns/fake-db";
import {
  deskConsents,
  toDeskOption,
  type DeskContactRow,
} from "./desk-consents";
import {
  clientFromContact,
  formInitial,
  formReducer,
} from "../../(dashboard)/dashboard/bookings/new/form-state";

/**
 * The desk's client search and how it reads a contact's two consents. The
 * search runs for real with the database replaced; `mock.module` is
 * process-wide, so the real module is put back afterwards.
 */

const none = {
  newsletter_subscribed: null,
  newsletter_unsubscribed_at: null,
  whatsapp_opted_in_at: null,
  whatsapp_marketing_opted_in_at: null,
  whatsapp_opted_out_at: null,
};

const row = (over: Partial<DeskContactRow> = {}): DeskContactRow => ({
  id: "c-1",
  first_name: "Ana",
  last_name: "García",
  email: "ana@example.com",
  phone: "+34600000000",
  gender: "female",
  preferred_language: "es",
  ...none,
  ...over,
});

describe("the two consents as the desk reads them", () => {
  test("nothing given is off for both", () => {
    expect(deskConsents(none)).toEqual({
      appointmentNotices: "off",
      marketing: "off",
    });
  });
  test("given is on; news and offers only with both channels", () => {
    expect(
      deskConsents({
        ...none,
        whatsapp_opted_in_at: "2026-01-01",
        newsletter_subscribed: true,
        whatsapp_marketing_opted_in_at: "2026-01-01",
      }),
    ).toEqual({ appointmentNotices: "on", marketing: "on" });
    expect(
      deskConsents({ ...none, newsletter_subscribed: true }).marketing,
    ).toBe("off");
  });
  test("a STOP withdraws both, an email unsubscribe news and offers", () => {
    expect(
      deskConsents({
        ...none,
        whatsapp_opted_in_at: "2026-01-01",
        whatsapp_opted_out_at: "2026-02-01",
      }),
    ).toEqual({ appointmentNotices: "stopped", marketing: "stopped" });
    expect(
      deskConsents({ ...none, newsletter_unsubscribed_at: "2026-02-01" }),
    ).toEqual({ appointmentNotices: "off", marketing: "stopped" });
  });
  test("a contact with no address is no option; a language that is not English is Spanish", () => {
    expect(toDeskOption(row({ email: null }))).toBeNull();
    expect(toDeskOption(row({ email: "  " }))).toBeNull();
    expect(toDeskOption(row({ preferred_language: null }))?.language).toBe(
      "es",
    );
    expect(toDeskOption(row({ preferred_language: "en" }))?.language).toBe(
      "en",
    );
  });
});

describe("the client step starts from a contact on file", () => {
  test("her details fill the form; a consent on file shows on, none starts the notices on", () => {
    const option = toDeskOption(row())!;
    expect(clientFromContact(option)).toEqual({
      contact: option,
      newClient: false,
      firstName: "Ana",
      lastName: "García",
      email: "ana@example.com",
      phone: "+34600000000",
      gender: "female",
      language: "es",
      marketing: false,
      appointmentNotices: true,
    });
  });
  test("a STOP starts both off; an unknown gender is unspecified", () => {
    const option = toDeskOption(
      row({ whatsapp_opted_out_at: "2026-02-01", gender: "x" }),
    )!;
    expect(clientFromContact(option)).toMatchObject({
      appointmentNotices: false,
      marketing: false,
      gender: "",
    });
  });
});

describe("the client step's three moments", () => {
  test("it opens on the search alone: no client, no new client, notices on", () => {
    expect(formInitial).toMatchObject({
      contact: null,
      newClient: false,
      appointmentNotices: true,
      marketing: false,
    });
  });
  test("New client shows the fields; Change goes back to the search, empty", () => {
    const typed = formReducer(
      formReducer(formInitial, { type: "NEW_CLIENT" }),
      { type: "SET_FIELD", field: "firstName", value: "Ana" },
    );
    expect(typed).toMatchObject({ newClient: true, firstName: "Ana" });
    expect(formReducer(typed, { type: "CLEAR_CONTACT" })).toMatchObject({
      newClient: false,
      contact: null,
      firstName: "",
      appointmentNotices: true,
    });
  });
  test("picking a client on file leaves the new-client fields", () => {
    const option = toDeskOption(row())!;
    const picked = formReducer(
      formReducer(formInitial, { type: "NEW_CLIENT" }),
      { type: "SELECT_CONTACT", value: option },
    );
    expect(picked).toMatchObject({ contact: option, newClient: false });
  });
});

let respond: (table: string, chain: Step[]) => unknown = () => ({
  data: [],
  error: null,
});
let queries: { table: string; chain: Step[] }[] = [];

const real = { admin: { ...(await import("@/lib/insforge-admin")) } };
let search: typeof import("./desk-contact-search").searchDeskContactsCore;
let newestFirst: typeof import("./desk-contact-search").newestFirst;

beforeAll(async () => {
  mock.module("@/lib/insforge-admin", () => ({
    ...real.admin,
    getAdminClient: () => {
      const { db, log } = chainDb((table, chain) => respond(table, chain));
      queries = log;
      return { database: db };
    },
  }));
  ({ searchDeskContactsCore: search, newestFirst } =
    await import("./desk-contact-search"));
});

afterAll(() => {
  mock.module("@/lib/insforge-admin", () => real.admin);
});

describe("the search", () => {
  test("admin and staff look through every contact with an address, one filter per word", async () => {
    respond = () => ({ data: [row()], error: null });
    const result = await search({ role: "staff", userId: "me" }, "Ana Gar");
    expect(result).toEqual({ ok: true, contacts: [toDeskOption(row())!] });
    const contacts = queries.find((q) => q.table === "contacts")!;
    expect(contacts.chain.filter((s) => s.name === "or")).toHaveLength(2);
    expect(has(contacts.chain, "in")).toBe(false);
    expect(queries.some((q) => q.table === "bookings")).toBe(false);
  });

  test("a partner looks only through the clients of her own bookings", async () => {
    respond = (table) =>
      table === "bookings"
        ? { data: [{ contact_id: "c-1" }, { contact_id: "c-1" }], error: null }
        : { data: [row()], error: null };
    await search({ role: "partner", userId: "p-1" }, "ana");
    const bookings = queries.find((q) => q.table === "bookings")!;
    expect(argsOf(bookings.chain, "eq")).toEqual(["partner_id", "p-1"]);
    const contacts = queries.find((q) => q.table === "contacts")!;
    expect(argsOf(contacts.chain, "in")).toEqual(["id", ["c-1"]]);
  });

  test("a partner with no clients, or a role that is not the team's, finds nobody", async () => {
    respond = () => ({ data: [], error: null });
    expect(await search({ role: "partner", userId: "p-1" }, "ana")).toEqual({
      ok: true,
      contacts: [],
    });
    expect(queries.some((q) => q.table === "contacts")).toBe(false);
    expect(await search({ role: "member", userId: "x" }, "ana")).toEqual({
      ok: true,
      contacts: [],
    });
  });

  test("too short, too long or not text is refused; what the filter grammar reads is dropped", async () => {
    for (const bad of ["a", " ", "x".repeat(81), 42, null]) {
      expect(await search({ role: "admin", userId: "me" }, bad)).toEqual({
        ok: false,
        error: "invalid",
      });
    }
    respond = () => ({ data: [], error: null });
    await search({ role: "admin", userId: "me" }, "ana,(x)*");
    const contacts = queries.find((q) => q.table === "contacts")!;
    for (const step of contacts.chain.filter((s) => s.name === "or")) {
      expect(String(step.args[0])).not.toMatch(/[(),]x|\*\*/);
    }
  });

  test("a database that fails is 'failed', never an empty list that looks like no match", async () => {
    respond = () => ({ data: null, error: { message: "down" } });
    expect(await search({ role: "admin", userId: "me" }, "ana")).toEqual({
      ok: false,
      error: "failed",
    });
  });
});

describe("a partner with many clients: the ids travel a hundred at a time", () => {
  const uuid = (n: number) =>
    `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  /** Contact n was last changed n minutes after 2026-01-01: a higher n is newer. */
  const stamp = (n: number) =>
    new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString();
  const contact = (n: number, updated: string | null = stamp(n)) => ({
    ...row({ id: uuid(n), email: `c${n}@example.com`, first_name: `N${n}` }),
    updated_at: updated,
  });
  const asked = (chain: Step[]) => (argsOf(chain, "in")?.[1] ?? []) as string[];
  const contactQueries = () => queries.filter((q) => q.table === "contacts");

  /**
   * Her bookings name `count` clients; the contacts table answers each chunk as
   * the database would: the rows of that chunk's ids, newest first, at most
   * as many as the chunk's `limit`.
   */
  function partnerWith(count: number, contacts = (n: number) => contact(n)) {
    respond = (table, chain) => {
      if (table === "bookings") {
        return {
          data: Array.from({ length: count }, (_, n) => ({
            contact_id: uuid(n),
          })),
          error: null,
        };
      }
      const ids = new Set(asked(chain));
      const limit = Number(argsOf(chain, "limit")?.[0]);
      const rows = Array.from({ length: count }, (_, n) => contacts(n))
        .filter((c) => ids.has(c.id))
        .sort((a, b) =>
          String(b.updated_at).localeCompare(String(a.updated_at)),
        );
      return { data: rows.slice(0, limit), error: null };
    };
  }

  test("450 clients are 5 requests of at most 100 ids, and the answer is the newest 8 of them all", async () => {
    partnerWith(450);
    const result = await search({ role: "partner", userId: "p-1" }, "Nx");
    const reads = contactQueries();
    expect(reads).toHaveLength(5);
    for (const read of reads) {
      expect(asked(read.chain).length).toBeLessThanOrEqual(100);
      // The same filters in each: the address, the words, the order, the cut.
      expect(has(read.chain, "not")).toBe(true);
      expect(read.chain.filter((s) => s.name === "or")).toHaveLength(1);
      expect(argsOf(read.chain, "order")).toEqual([
        "updated_at",
        { ascending: false },
      ]);
      expect(argsOf(read.chain, "limit")).toEqual([8]);
    }
    // Together they asked for each client once.
    expect(reads.flatMap((r) => asked(r.chain))).toHaveLength(450);
    expect(result.ok && result.contacts.map((c) => c.id)).toEqual(
      [449, 448, 447, 446, 445, 444, 443, 442].map(uuid),
    );
  });

  test("the newest clients may sit in any chunk: the cut is made after the merge", async () => {
    // Clients 0..449; the newest eight are the FIRST chunk's, 3 are the last's.
    partnerWith(450, (n) =>
      contact(n, stamp(n < 5 ? 10_000 + n : n >= 445 ? 5_000 + n : n)),
    );
    const result = await search({ role: "partner", userId: "p-1" }, "Nx");
    expect(result.ok && result.contacts.map((c) => c.id)).toEqual(
      [4, 3, 2, 1, 0, 449, 448, 447].map(uuid),
    );
  });

  test("a contact with no date comes first, as Postgres puts it in a descending order", async () => {
    partnerWith(250, (n) => contact(n, n === 120 ? null : stamp(n)));
    const result = await search({ role: "partner", userId: "p-1" }, "Nx");
    expect(result.ok && result.contacts[0]?.id).toBe(uuid(120));
    expect(result.ok && result.contacts).toHaveLength(8);
  });

  test("an error in one chunk is 'failed', never a list that is only part of the clients", async () => {
    partnerWith(450);
    const answer = respond;
    let seen = 0;
    respond = (table, chain) => {
      if (table === "contacts") {
        seen += 1;
        if (seen === 3) return { data: null, error: { message: "boom" } };
      }
      return answer(table, chain);
    };
    expect(await search({ role: "partner", userId: "p-1" }, "Nx")).toEqual({
      ok: false,
      error: "failed",
    });
  });

  test("a chunk that throws is 'failed' too", async () => {
    partnerWith(450);
    const answer = respond;
    let seen = 0;
    respond = (table, chain) => {
      if (table === "contacts") {
        seen += 1;
        if (seen === 2) throw new Error("socket closed");
      }
      return answer(table, chain);
    };
    expect(await search({ role: "partner", userId: "p-1" }, "Nx")).toEqual({
      ok: false,
      error: "failed",
    });
  });

  test("admin and staff still make ONE query with no id list, whatever the table holds", async () => {
    partnerWith(450);
    await search({ role: "admin", userId: "a" }, "Nx");
    expect(contactQueries()).toHaveLength(1);
    expect(has(contactQueries()[0]!.chain, "in")).toBe(false);
  });
});

describe("newestFirst", () => {
  const at = (updated_at: string | null, id = "x") => ({ id, updated_at });
  test("newest first, cut to the limit; a missing date first; an unreadable one last", () => {
    const rows = [
      at("2026-01-01T00:00:00+00:00", "old"),
      at(null, "none"),
      at("2026-03-01T00:00:00.5+00:00", "new"),
      at("not a date", "bad"),
      at("2026-02-01T00:00:00+00:00", "mid"),
    ];
    expect(newestFirst(rows, 10).map((r) => r.id)).toEqual([
      "none",
      "new",
      "mid",
      "old",
      "bad",
    ]);
    expect(newestFirst(rows, 2).map((r) => r.id)).toEqual(["none", "new"]);
    // The input is not reordered.
    expect(rows[0]!.id).toBe("old");
  });
  test("dates in different notations are compared as moments, not as text", () => {
    expect(
      newestFirst(
        [
          at("2026-01-01T00:00:00.9+00:00", "a"),
          at("2026-01-01T00:00:00+00:00", "b"),
          at("2026-01-01T01:00:00+01:00", "c"),
        ],
        3,
      ).map((r) => r.id)[0],
    ).toBe("a");
  });
});
