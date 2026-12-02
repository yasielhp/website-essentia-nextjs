/**
 * Long lists of ids in a request.
 *
 * PostgREST sends `.in("id", [...])` in the address of the request, and the
 * gateway in front of the database (Kong) buffers about 8 KB of it: 183 uuids
 * already weigh about 7 KB, and a request past the buffer is refused (414/431)
 * whatever the query says. Several reads take lists that grow with the data (a
 * campaign's picked contacts, a race's registrations, the bookings waiting to
 * be released), so they go through here, a hundred ids at a time (about 4 KB).
 *
 * PURE and browser-safe: no client, no table name. The caller hands in the
 * query as a function of its ids, so the literal `db.from("table")` stays at
 * the call site, where the guards that read the source can see it.
 */

/** Ids per request: a hundred uuids are about 4 KB, half of what the gateway keeps. */
export const ID_CHUNK_SIZE = 100;

/** Requests in flight at once: the caller's own deadline still has to hold. */
export const ID_CHUNK_CONCURRENCY = 4;

/** The ids once each, in the order they first appear. */
export function uniqueIds(ids: Iterable<string>): string[] {
  return [...new Set(ids)];
}

/** `items` cut into pieces of at most `size`, in order. */
export function chunk<T>(
  items: readonly T[],
  size: number = ID_CHUNK_SIZE,
): T[][] {
  if (!Number.isInteger(size) || size < 1) {
    throw new RangeError("The size of a chunk must be a whole number above 0");
  }
  const pieces: T[][] = [];
  for (let start = 0; start < items.length; start += size) {
    pieces.push(items.slice(start, start + size));
  }
  return pieces;
}

/** What a PostgREST read answers, as far as this module reads it. */
export type ChunkAnswer<Row, E extends { message: string }> = {
  data: Row[] | null;
  error: E | null;
};

/**
 * Runs a read once per chunk of ids and answers as ONE read would: the rows of
 * every chunk, in the order of the chunks, or the first error.
 *
 *  - The ids are taken once each (an id listed twice would land in two chunks
 *    and come back twice, which a single `.in` never does).
 *  - Up to `ID_CHUNK_CONCURRENCY` chunks run at once; the answers are put
 *    back by chunk, never by who finished first. A list that fits one chunk
 *    makes exactly one request, the one the caller wrote.
 *  - A chunk that answers an error ends the call: no further chunk starts,
 *    those already running are waited for (nothing is left unhandled), and the
 *    answer is `{ data: null, error }`, so the caller's own `if (error)` is
 *    what it always was. Rows already read are dropped: a half list that looks
 *    whole is worse than a failed read.
 *  - A chunk that THROWS (a rejected promise) rejects the call, as the single
 *    read would have.
 *  - Ordering and `limit` of the query apply to each chunk. A caller that
 *    sorts or cuts the rows does it on the merged list.
 *
 * No ids means no request and no rows.
 */
export async function selectInChunks<Row, E extends { message: string }>(
  ids: Iterable<string>,
  run: (ids: string[]) => PromiseLike<ChunkAnswer<Row, E>>,
  options: { size?: number; concurrency?: number } = {},
): Promise<ChunkAnswer<Row, E>> {
  const pieces = chunk(uniqueIds(ids), options.size ?? ID_CHUNK_SIZE);
  if (pieces.length === 0) return { data: [], error: null };

  const concurrency = Math.max(
    1,
    Math.min(options.concurrency ?? ID_CHUNK_CONCURRENCY, pieces.length),
  );
  const answers: Row[][] = new Array(pieces.length);
  let next = 0;
  // In an object, not a variable: the workers write it and TypeScript would
  // otherwise read it as the `null` it started as.
  const state: { stop: { error: E } | { thrown: unknown } | null } = {
    stop: null,
  };

  async function worker(): Promise<void> {
    while (state.stop === null) {
      const index = next;
      next += 1;
      if (index >= pieces.length) return;
      try {
        const answer = await run(pieces[index]!);
        if (answer.error) {
          state.stop ??= { error: answer.error };
          return;
        }
        answers[index] = answer.data ?? [];
      } catch (thrown) {
        state.stop ??= { thrown };
        return;
      }
    }
  }

  // The workers catch everything themselves, so this never rejects and every
  // request in flight has settled by the time it returns.
  await Promise.all(Array.from({ length: concurrency }, worker));

  const { stop } = state;
  if (stop !== null) {
    if ("thrown" in stop) throw stop.thrown;
    return { data: null, error: stop.error };
  }
  return { data: answers.flat(), error: null };
}
