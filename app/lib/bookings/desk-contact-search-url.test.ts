import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { createClient } from "@supabase/supabase-js";

/**
 * How long the address of each request of the partner's client search is, on
 * the REAL PostgREST query builder (supabase-js with `fetch` replaced): the
 * gateway in front of the database keeps about 8 KB of it. The ids go in a
 * hundred at a time and the other parts of the query (the twelve columns, one
 * `or` per word) are at their longest, which is what this measures.
 */

const GATEWAY_BUFFER = 8 * 1024;
const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const urls: { table: string; url: string }[] = [];
const fakeFetch = async (input: unknown) => {
  const url = String(input instanceof Request ? input.url : input);
  const table = new URL(url).pathname.split("/").pop()!;
  urls.push({ table, url });
  const rows =
    table === "bookings"
      ? Array.from({ length: 2000 }, (_, n) => ({ contact_id: uuid(n) }))
      : [];
  return Response.json(rows);
};

const real = { admin: { ...(await import("@/lib/insforge-admin")) } };
let search: typeof import("./desk-contact-search").searchDeskContactsCore;

beforeAll(async () => {
  const client = createClient("https://api.example.test", "key-for-tests", {
    global: { fetch: fakeFetch as unknown as typeof fetch },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  mock.module("@/lib/insforge-admin", () => ({
    ...real.admin,
    getAdminClient: () => ({ database: client["rest"] }),
  }));
  ({ searchDeskContactsCore: search } = await import("./desk-contact-search"));
});

afterAll(() => {
  mock.module("@/lib/insforge-admin", () => real.admin);
});

describe("the partner's client search, as the gateway sees it", () => {
  test("2000 clients are 20 requests, each far under the 8 KB the gateway keeps", async () => {
    urls.length = 0;
    // Four words, as long as the 80 characters of a search allow.
    const query =
      "abcdefghijklmnopqrs tuvwxyzabcdefghijkl mnopqrstuvwxyzabcdef ghijklmnopq";
    const result = await search({ role: "partner", userId: "p-1" }, query);
    expect(result.ok).toBe(true);
    const reads = urls.filter((u) => u.table === "contacts");
    expect(reads).toHaveLength(20);
    const longest = Math.max(...reads.map((r) => r.url.length));
    expect(longest).toBeLessThan(GATEWAY_BUFFER * 0.75);
  });

  test("the same ids in one request would not have fitted", () => {
    // What the old code sent: all 183+ ids in one `in(...)`.
    const params = new URLSearchParams({
      id: `in.(${Array.from({ length: 183 }, (_, n) => uuid(n)).join(",")})`,
    });
    expect(params.toString().length).toBeGreaterThan(7_000);
  });
});
