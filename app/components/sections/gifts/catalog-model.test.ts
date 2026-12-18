import { describe, expect, test } from "bun:test";
import {
  effectiveFilter,
  filterItems,
  groupsPresent,
  pickHomeGifts,
  showsFilters,
  type GiftCatalogItem,
} from "./catalog-model";

const item = (
  tierId: string,
  group: GiftCatalogItem["group"],
): GiftCatalogItem => ({
  tierId,
  name: tierId,
  group,
  minutes: 60,
  priceCents: 7000,
  priceText: "70 €",
  copyKey: null,
});

const FACIAL = item("a", "facial");
const BODY = item("b", "body");
const BODY2 = item("c", "body");
const EXPERIENCE = item("d", "experience");

describe("groupsPresent", () => {
  test("lists the groups that have something, in the fixed order", () => {
    expect(groupsPresent([EXPERIENCE, BODY, FACIAL])).toEqual([
      "facial",
      "body",
      "experience",
    ]);
    expect(groupsPresent([BODY, BODY2])).toEqual(["body"]);
    expect(groupsPresent([])).toEqual([]);
  });
});

describe("filterItems", () => {
  test("all lets everything through, and a group only its own", () => {
    const all = [FACIAL, BODY, BODY2, EXPERIENCE];
    expect(filterItems(all, "all")).toEqual(all);
    expect(filterItems(all, "body")).toEqual([BODY, BODY2]);
    expect(filterItems(all, "experience")).toEqual([EXPERIENCE]);
    expect(filterItems([FACIAL], "experience")).toEqual([]);
  });

  test("does not hand back the list it was given", () => {
    const all = [FACIAL];
    expect(filterItems(all, "all")).not.toBe(all);
  });
});

describe("effectiveFilter", () => {
  test("keeps a filter that still has treatments, else falls back to all", () => {
    expect(effectiveFilter([FACIAL, BODY], "body")).toBe("body");
    // The experiences are off today: nothing is left selected over nothing.
    expect(effectiveFilter([FACIAL, BODY], "experience")).toBe("all");
    expect(effectiveFilter([], "facial")).toBe("all");
    expect(effectiveFilter([FACIAL], "all")).toBe("all");
  });
});

describe("showsFilters", () => {
  test("only when there are at least two groups to tell apart", () => {
    expect(showsFilters([])).toBe(false);
    expect(showsFilters([FACIAL])).toBe(false);
    expect(showsFilters([BODY, BODY2])).toBe(false);
    expect(showsFilters([FACIAL, BODY])).toBe(true);
  });
});

describe("pickHomeGifts", () => {
  const FACIAL2 = item("e", "facial");
  const EXPERIENCE2 = item("f", "experience");

  test("one of each group first, in the fixed order", () => {
    expect(
      pickHomeGifts([EXPERIENCE, BODY, BODY2, FACIAL, FACIAL2]).map(
        (i) => i.tierId,
      ),
    ).toEqual(["a", "b", "d"]);
  });

  test("a group with nothing leaves its turn to the others", () => {
    expect(
      pickHomeGifts([BODY, BODY2, FACIAL, FACIAL2]).map((i) => i.tierId),
    ).toEqual(["a", "e", "b"]);
    expect(pickHomeGifts([BODY, BODY2]).map((i) => i.tierId)).toEqual([
      "b",
      "c",
    ]);
  });

  test("never more than the limit, nothing from nothing", () => {
    expect(
      pickHomeGifts([FACIAL, FACIAL2, BODY, BODY2, EXPERIENCE, EXPERIENCE2]),
    ).toHaveLength(3);
    expect(
      pickHomeGifts([FACIAL, BODY, EXPERIENCE], 2).map((i) => i.tierId),
    ).toEqual(["a", "b"]);
    expect(pickHomeGifts([])).toEqual([]);
  });
});
