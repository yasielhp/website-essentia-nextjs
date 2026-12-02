import { describe, expect, test } from "bun:test";
import { argsOf, chainDb, type Step } from "@/lib/campaigns/fake-db";
import { readRegistrantNames } from "./registrants";

/**
 * The names the dashboard shows beside the registrations of a race or a course.
 * A race can have hundreds of registrations and their ids travel in the address
 * of the request, so each lookup goes a hundred at a time.
 */

const uuid = (kind: string, n: number) =>
  `${kind}000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const contactId = (n: number) => uuid("c", n);
const userId = (n: number) => uuid("a", n);
const range = <T>(count: number, make: (n: number) => T): T[] =>
  Array.from({ length: count }, (_, n) => make(n));

const contactRow = (n: number) => ({
  id: contactId(n),
  first_name: `First${n}`,
  last_name: n % 2 === 0 ? `Last${n}` : null,
  email: `c${n}@example.com`,
  phone: n % 3 === 0 ? null : `+3460000${n}`,
});
const profileRow = (n: number) => ({
  id: userId(n),
  full_name: n % 2 === 0 ? `Person ${n}` : null,
  email: `u${n}@example.com`,
});

const asked = (chain: Step[]) => (argsOf(chain, "in")?.[1] ?? []) as string[];

function database(options: { failOn?: string } = {}) {
  const built = chainDb((table, chain) => {
    if (table === options.failOn) {
      return { data: null, error: { message: "boom" } };
    }
    const ids = new Set(asked(chain));
    const rows =
      table === "contacts"
        ? range(1000, (n) => n).map(contactRow)
        : range(1000, (n) => n).map(profileRow);
    return { data: rows.filter((row) => ids.has(row.id)), error: null };
  });
  const from = (table: string) => built.log.filter((q) => q.table === table);
  return { ...built, from };
}

describe("readRegistrantNames", () => {
  test("450 contacts and 250 accounts are 5 + 3 requests of at most 100 ids, and everybody has a name", async () => {
    const { db, from } = database();
    const { contactMap, profileMap } = await readRegistrantNames(
      db,
      range(450, contactId),
      range(250, userId),
    );
    expect(from("contacts")).toHaveLength(5);
    expect(from("profiles")).toHaveLength(3);
    for (const q of [...from("contacts"), ...from("profiles")]) {
      expect(asked(q.chain).length).toBeLessThanOrEqual(100);
    }
    expect(Object.keys(contactMap)).toHaveLength(450);
    expect(Object.keys(profileMap)).toHaveLength(250);
  });

  test("a contact's name is her first and last name together, or nothing; an account keeps its own", async () => {
    const { db } = database();
    const { contactMap, profileMap } = await readRegistrantNames(
      db,
      [contactId(2), contactId(1)],
      [userId(2), userId(1)],
    );
    expect(contactMap[contactId(2)]).toEqual({
      full_name: "First2 Last2",
      email: "c2@example.com",
      phone: "+34600002",
    });
    expect(contactMap[contactId(1)]!.full_name).toBe("First1");
    expect(profileMap[userId(2)]).toEqual({
      full_name: "Person 2",
      email: "u2@example.com",
    });
    expect(profileMap[userId(1)]!.full_name).toBeNull();
  });

  test("nobody to look up is no request", async () => {
    const { db, log } = database();
    expect(await readRegistrantNames(db, [], [])).toEqual({
      contactMap: {},
      profileMap: {},
    });
    expect(log).toHaveLength(0);
  });

  test("a lookup that fails leaves its people without a name and the other lookup untouched", async () => {
    const { db } = database({ failOn: "contacts" });
    const { contactMap, profileMap } = await readRegistrantNames(
      db,
      range(450, contactId),
      range(10, userId),
    );
    expect(contactMap).toEqual({});
    expect(Object.keys(profileMap)).toHaveLength(10);
  });
});
