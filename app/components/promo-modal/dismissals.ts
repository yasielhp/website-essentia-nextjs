import {
  browserStorage,
  dismissedVersions,
  readStoredPromo,
  storedStateOf,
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
 * which is the best a browser that keeps nothing allows. The memory keeps WHAT
 * she did with each version too, so the button to open the window again
 * (`stateOf`) follows her within the visit even when nothing can be stored.
 *
 * `getStorage` is a function so a test can hand over a storage that throws or
 * changes, and so the lookup of `localStorage` (which itself throws in some
 * browsers) is made at the moment of use and never at import.
 */
export type Dismissals = {
  /** Every version she closed, used or hid the button of: the memory's and the storage's. */
  all(): string[];
  /**
   * What she last did with this version: this visit's memory first (her latest
   * action in this tab), then the storage; null when neither knows it.
   */
  stateOf(version: string): PromoDismissal | null;
  /** Remembers one; false when the storage did not keep it (the memory did). */
  add(version: string, state: PromoDismissal): boolean;
};

export function createDismissals(
  getStorage: () => PromoStorage | null = browserStorage,
): Dismissals {
  const memory = new Map<string, PromoDismissal>();
  const storage = (): PromoStorage | null => {
    try {
      return getStorage();
    } catch {
      return null;
    }
  };
  return {
    all: () => [
      ...new Set([
        ...dismissedVersions(readStoredPromo(storage())),
        ...memory.keys(),
      ]),
    ],
    stateOf: (version) =>
      memory.get(version) ?? storedStateOf(readStoredPromo(storage()), version),
    add: (version, state) => {
      if (version !== "") memory.set(version, state);
      return writeStoredPromo(version, state, storage());
    },
  };
}

/** The one of this page view: the loader and the window share it. */
export const pageDismissals: Dismissals = createDismissals();
