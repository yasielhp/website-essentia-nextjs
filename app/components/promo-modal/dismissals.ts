import {
  browserStorage,
  dismissedVersions,
  readStoredPromo,
  writeStoredPromo,
  type PromoDismissal,
  type PromoStorage,
} from "./decide";

/**
 * What this visitor has closed or used, as the window asks it: the browser's
 * storage (`readStoredPromo`, which is what survives to the next visit and to
 * the other tabs) AND a set kept in memory for the rest of this visit.
 *
 * The memory is what makes a storage that cannot be written (a private window,
 * blocked site data, a full disk) cost her nothing within the visit: the
 * window she closed does not come back on the next page, nor when she switches
 * language, nor when the page asks again. Across visits it can do nothing,
 * which is the best a browser that keeps nothing allows.
 *
 * `getStorage` is a function so a test can hand over a storage that throws or
 * changes, and so the lookup of `localStorage` (which itself throws in some
 * browsers) is made at the moment of use and never at import.
 */
export type Dismissals = {
  /** Every version she closed or used: the memory's and the storage's. */
  all(): string[];
  /** Remembers one; false when the storage did not keep it (the memory did). */
  add(version: string, state: PromoDismissal): boolean;
};

export function createDismissals(
  getStorage: () => PromoStorage | null = browserStorage,
): Dismissals {
  const memory = new Set<string>();
  const storage = (): PromoStorage | null => {
    try {
      return getStorage();
    } catch {
      return null;
    }
  };
  return {
    all: () => [
      ...new Set([...dismissedVersions(readStoredPromo(storage())), ...memory]),
    ],
    add: (version, state) => {
      if (version !== "") memory.add(version);
      return writeStoredPromo(version, state, storage());
    },
  };
}

/** The one of this page view: the loader and the window share it. */
export const pageDismissals: Dismissals = createDismissals();
