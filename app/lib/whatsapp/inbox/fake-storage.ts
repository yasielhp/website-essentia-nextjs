/**
 * An in-memory stand-in for the Storage API of the inbox's bucket, for tests
 * only: nothing in the app imports this file. It keeps the paths of the files
 * (a name, no bytes: the tests ask what is THERE) by bucket, answers `list` of
 * a folder the way Storage does (the names directly under it, paged by
 * `limit` and `offset`) and `remove` of a list of paths, and lets a test make
 * either fail.
 *
 * It names no bucket: whatever name the code under test passes is the one kept,
 * so the bucket's name stays written in `bucket.ts` alone.
 */

import type { Storage } from "@/lib/supabase-client";

export type FakeStorageOptions = {
  /** Whether listing this folder fails with a storage error. */
  failList?: (folder: string) => boolean;
  /** Whether removing these paths fails with a storage error. */
  failRemove?: (paths: string[]) => boolean;
};

export function memoryStorage(
  initial: Record<string, string[]> = {},
  options: FakeStorageOptions = {},
) {
  /** Bucket name to the paths in it (`<folder>/<file>`). */
  const files = new Map<string, Set<string>>(
    Object.entries(initial).map(([bucket, paths]) => [bucket, new Set(paths)]),
  );
  const calls: { op: "list" | "remove"; bucket: string; args: unknown }[] = [];
  const bucketOf = (name: string) => {
    let set = files.get(name);
    if (!set) {
      set = new Set();
      files.set(name, set);
    }
    return set;
  };

  const storage = {
    from: (bucket: string) => ({
      list: async (
        folder: string,
        opts: { limit?: number; offset?: number } = {},
      ) => {
        calls.push({ op: "list", bucket, args: { folder, ...opts } });
        if (options.failList?.(folder)) {
          return { data: null, error: { message: "list refused" } };
        }
        const prefix = `${folder}/`;
        const names = [...bucketOf(bucket)]
          .filter((path) => path.startsWith(prefix))
          .map((path) => path.slice(prefix.length))
          .filter((name) => !name.includes("/"))
          .sort();
        const offset = opts.offset ?? 0;
        const limit = opts.limit ?? 100;
        return {
          data: names.slice(offset, offset + limit).map((name) => ({ name })),
          error: null,
        };
      },
      remove: async (paths: string[]) => {
        calls.push({ op: "remove", bucket, args: paths });
        if (options.failRemove?.(paths)) {
          return { data: null, error: { message: "remove refused" } };
        }
        const set = bucketOf(bucket);
        const removed = paths.filter((path) => set.delete(path));
        return { data: removed.map((name) => ({ name })), error: null };
      },
    }),
  };

  return {
    storage: storage as unknown as Storage,
    /** The paths now in a bucket, sorted. */
    paths: (bucket: string) => [...bucketOf(bucket)].sort(),
    calls,
  };
}
