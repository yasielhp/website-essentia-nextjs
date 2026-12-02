import { describe, expect, test } from "bun:test";
import { argsOf, chainDb, type Step } from "@/lib/campaigns/fake-db";
import {
  chunk,
  ID_CHUNK_CONCURRENCY,
  ID_CHUNK_SIZE,
  selectInChunks,
  uniqueIds,
} from "./chunk-ids";

/**
 * Long lists of ids travel in the address of the request and the gateway keeps
 * about 8 KB of it: the helper cuts them into requests of at most a hundred.
 */

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ids = (count: number) => Array.from({ length: count }, (_, i) => uuid(i));

type Person = { id: string; n: number };
const everybody: Person[] = ids(1000).map((id, n) => ({ id, n }));

/** The ids the chunk's `.in("id", …)` asked for. */
const askedBy = (chain: Step[]): string[] =>
  (argsOf(chain, "in")?.[1] ?? []) as string[];

/** A table that answers an `in` the way the database does. */
function table(respond?: (asked: string[], index: number) => unknown) {
  let index = 0;
  const built = chainDb(async (_table, chain) => {
    const asked = askedBy(chain);
    const at = index;
    index += 1;
    const custom = await respond?.(asked, at);
    if (custom !== undefined) return custom;
    return { data: everybody.filter((p) => asked.includes(p.id)), error: null };
  });
  const read = (list: string[]) =>
    selectInChunks<Person, { message: string }>(list, (chunkOfIds) =>
      built.db.from("contacts").select("id, n").in("id", chunkOfIds),
    );
  return { ...built, read };
}

describe("chunk", () => {
  test("cuts in order, and the last piece takes what is left", () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunk([1, 2, 3, 4], 2)).toEqual([
      [1, 2],
      [3, 4],
    ]);
    expect(chunk([], 2)).toEqual([]);
    expect(chunk(ids(250)).map((piece) => piece.length)).toEqual([
      100, 100, 50,
    ]);
  });

  test("a size that is not a whole number above 0 is refused, not looped on", () => {
    for (const size of [0, -1, 1.5, Number.NaN]) {
      expect(() => chunk([1], size)).toThrow(RangeError);
    }
  });
});

describe("uniqueIds", () => {
  test("each id once, in the order it first appears", () => {
    expect(uniqueIds(["b", "a", "b", "c", "a"])).toEqual(["b", "a", "c"]);
  });
});

describe("a hundred ids are small enough for the gateway", () => {
  // As postgrest-js writes the address: the parameter goes through
  // `URLSearchParams`, so every comma and parenthesis is three characters.
  const addressOf = (list: string[]) =>
    new URLSearchParams({ id: `in.(${list.join(",")})` }).toString();

  test("the ids of one chunk stay under half of the 8 KB the gateway keeps", () => {
    const piece = chunk(ids(450))[0]!;
    expect(piece).toHaveLength(ID_CHUNK_SIZE);
    expect(addressOf(piece).length).toBeLessThan(4_096);
  });

  test("and the case that made this necessary: 183 ids are about 7 KB", () => {
    expect(addressOf(ids(183)).length).toBeGreaterThan(7_000);
  });
});

describe("selectInChunks", () => {
  test("450 ids are 5 requests of at most 100, and every row comes back once", async () => {
    const { read, log } = table();
    const { data, error } = await read(ids(450));
    expect(error).toBeNull();
    expect(log).toHaveLength(5);
    const sizes = log.map((q) => askedBy(q.chain).length);
    expect(sizes).toEqual([100, 100, 100, 100, 50]);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(100);
    expect(data).toHaveLength(450);
    expect(new Set(data!.map((p) => p.id)).size).toBe(450);
  });

  test("the rows are in the order of the chunks, not of whoever answered first", async () => {
    // The first chunk answers last.
    const { read } = table(async (_asked, index) => {
      await new Promise((resolve) => setTimeout(resolve, index === 0 ? 30 : 1));
      return undefined;
    });
    const { data } = await read(ids(250));
    expect(data!.map((p) => p.n)).toEqual(
      Array.from({ length: 250 }, (_, i) => i),
    );
  });

  test("a list that fits one chunk is ONE request, the one the caller wrote", async () => {
    const { read, log } = table();
    await read(ids(100));
    expect(log).toHaveLength(1);
    expect(askedBy(log[0]!.chain)).toEqual(ids(100));
    expect(log[0]!.chain.map((s) => s.name)).toEqual(["select", "in"]);
  });

  test("an id listed twice comes back once, as one `in` would answer", async () => {
    const { read, log } = table();
    // The repeat lands in another chunk if nobody takes it out.
    const list = [...ids(100), ...ids(100)];
    const { data } = await read(list);
    expect(log).toHaveLength(1);
    expect(data).toHaveLength(100);
  });

  test("no ids is no request and no rows", async () => {
    const { read, log } = table();
    expect(await read([])).toEqual({ data: [], error: null });
    expect(log).toHaveLength(0);
  });

  test("an id the database does not know is simply missing, as with one request", async () => {
    const { read } = table();
    const { data, error } = await read([...ids(150), uuid(99_999)]);
    expect(error).toBeNull();
    expect(data).toHaveLength(150);
  });

  test("at most four requests are in flight at once", async () => {
    let running = 0;
    let most = 0;
    const { read, log } = table(async () => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      return undefined;
    });
    const { data } = await read(ids(1000));
    expect(log).toHaveLength(10);
    expect(data).toHaveLength(1000);
    expect(most).toBe(ID_CHUNK_CONCURRENCY);
    expect(ID_CHUNK_CONCURRENCY).toBeLessThanOrEqual(4);
  });

  test("an error in one chunk fails the whole call and no rows leak out", async () => {
    const { read } = table((_asked, index) =>
      index === 2 ? { data: null, error: { message: "boom" } } : undefined,
    );
    expect(await read(ids(450))).toEqual({
      data: null,
      error: { message: "boom" },
    });
  });

  test("after an error no further chunk starts, and the ones running are waited for", async () => {
    let finished = 0;
    const { read, log } = table(async (_asked, index) => {
      if (index === 0) return { data: null, error: { message: "first" } };
      // The other three workers are mid-request when the first one fails.
      await new Promise((resolve) => setTimeout(resolve, 20));
      finished += 1;
      return undefined;
    });
    const answer = await read(ids(1000));
    expect(answer.error).toEqual({ message: "first" });
    expect(answer.data).toBeNull();
    // Four started (the pool), none after the failure: six chunks never began.
    expect(log).toHaveLength(ID_CHUNK_CONCURRENCY);
    // And none was still running when the answer came back.
    expect(finished).toBe(ID_CHUNK_CONCURRENCY - 1);
  });

  test("a chunk that throws rejects the call, as the single read would have", async () => {
    const { read } = table((_asked, index) => {
      if (index === 1) throw new Error("socket closed");
      return undefined;
    });
    await expect(read(ids(450))).rejects.toThrow("socket closed");
  });

  test("a read that answers no rows and no error is an empty chunk", async () => {
    const { read } = table(() => ({ data: null, error: null }));
    expect(await read(ids(150))).toEqual({ data: [], error: null });
  });

  test("the size and the concurrency can be asked for", async () => {
    const built = chainDb(async (_t, chain) => ({
      data: askedBy(chain).map((id) => ({ id })),
      error: null,
    }));
    const answer = await selectInChunks<{ id: string }, { message: string }>(
      ids(10),
      (piece) => built.db.from("t").select("id").in("id", piece),
      { size: 3, concurrency: 1 },
    );
    expect(built.log.map((q) => askedBy(q.chain).length)).toEqual([3, 3, 3, 1]);
    expect(answer.data).toHaveLength(10);
  });
});
