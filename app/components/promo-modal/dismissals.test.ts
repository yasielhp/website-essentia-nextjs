import { describe, expect, test } from "bun:test";
import { PROMO_STATE_KEY, type PromoStorage } from "./decide";
import { createDismissals } from "./dismissals";

const memoryStorage = () => {
  let value: string | null = null;
  const storage: PromoStorage = {
    getItem: (key) => (key === PROMO_STATE_KEY ? value : null),
    setItem: (key, next) => {
      if (key === PROMO_STATE_KEY) value = next;
    },
  };
  return storage;
};

const blocked: PromoStorage = {
  getItem: () => {
    throw new Error("blocked");
  },
  setItem: () => {
    throw new Error("blocked");
  },
};

describe("what this visitor closed or used", () => {
  test("a working storage keeps it, and another tab (another instance on the same storage) sees it", () => {
    const storage = memoryStorage();
    const tab = createDismissals(() => storage);
    expect(tab.add("aaaa", "closed")).toBe(true);
    expect(createDismissals(() => storage).all()).toEqual(["aaaa"]);
  });

  test("a storage that throws on every access: the memory of this visit holds what she did, and it costs nothing", () => {
    const visit = createDismissals(() => blocked);
    expect(visit.all()).toEqual([]);
    expect(visit.add("aaaa", "closed")).toBe(false);
    expect(visit.add("bbbb", "applied")).toBe(false);
    expect(visit.all().sort()).toEqual(["aaaa", "bbbb"]);
  });

  test("the lookup of the storage itself can throw (some browsers) and is the same", () => {
    const visit = createDismissals(() => {
      throw new Error("no localStorage here");
    });
    expect(visit.all()).toEqual([]);
    expect(visit.add("aaaa", "closed")).toBe(false);
    expect(visit.all()).toEqual(["aaaa"]);
  });

  test("no storage at all is the same", () => {
    const visit = createDismissals(() => null);
    visit.add("aaaa", "closed");
    expect(visit.all()).toEqual(["aaaa"]);
  });

  test("a storage that stops working half way keeps what the visit knows and what it still holds", () => {
    const storage = memoryStorage();
    let working = true;
    const visit = createDismissals(() => (working ? storage : blocked));
    visit.add("aaaa", "closed");
    working = false;
    visit.add("bbbb", "closed");
    expect(visit.all().sort()).toEqual(["aaaa", "bbbb"]);
  });

  test("what she last did with a version is known within the visit even when nothing can be stored, and the latest action wins", () => {
    const visit = createDismissals(() => blocked);
    expect(visit.stateOf("aaaa")).toBeNull();
    visit.add("aaaa", "closed");
    expect(visit.stateOf("aaaa")).toBe("closed");
    visit.add("aaaa", "hidden");
    expect(visit.stateOf("aaaa")).toBe("hidden");
    expect(visit.all()).toEqual(["aaaa"]);
  });

  test("a working storage answers what she did on an earlier visit (a new instance, as a new page load)", () => {
    const storage = memoryStorage();
    createDismissals(() => storage).add("aaaa", "closed");
    createDismissals(() => storage).add("bbbb", "applied");
    createDismissals(() => storage).add("cccc", "hidden");
    const later = createDismissals(() => storage);
    expect(later.stateOf("aaaa")).toBe("closed");
    expect(later.stateOf("bbbb")).toBe("applied");
    expect(later.stateOf("cccc")).toBe("hidden");
    expect(later.stateOf("dddd")).toBeNull();
    expect(later.all().sort()).toEqual(["aaaa", "bbbb", "cccc"]);
  });

  test("nothing empty is remembered", () => {
    const visit = createDismissals(() => null);
    visit.add("", "closed");
    expect(visit.all()).toEqual([]);
  });
});
