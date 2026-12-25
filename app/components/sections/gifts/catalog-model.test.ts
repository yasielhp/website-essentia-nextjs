import { describe, expect, test } from "bun:test";
import {
  featuredHomeGifts,
  groupsPresent,
  pickHomeGifts,
  type GiftCatalogItem,
} from "./catalog-model";

const item = (
  tierId: string,
  group: GiftCatalogItem["group"],
): GiftCatalogItem => ({
  tierId,
  serviceId: "manual-therapies",
  slug: tierId,
  name: tierId,
  group,
  minutes: 60,
  priceCents: 7000,
  priceText: "70 €",
  copyKey: null,
  image: null,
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

describe("featuredHomeGifts", () => {
  const all = [FACIAL, BODY, BODY2, EXPERIENCE];
  const ids = (featured: (string | null)[], items = all) =>
    featuredHomeGifts(items, featured).map((i) => i.tierId);

  test("nobody has chosen: the band as it always was", () => {
    expect(ids([null, null, null])).toEqual(
      pickHomeGifts(all).map((i) => i.tierId),
    );
  });

  test("the chosen ones, in the order they were chosen", () => {
    expect(ids(["d", "c", "a"])).toEqual(["d", "c", "a"]);
  });

  test("an automatic place is filled with another one, never a repeated one", () => {
    expect(ids([null, "a", null])).toEqual(["b", "a", "d"]);
    expect(ids(["b", null, null])).toEqual(["b", "a", "c"]);
  });

  test("one that is not on sale any more leaves its place to another", () => {
    expect(ids(["gone", "d", "b"])).toEqual(["a", "d", "b"]);
  });

  test("with fewer on sale than places there is no gap", () => {
    expect(ids(["gone", null, "a"], [FACIAL, BODY])).toEqual(["b", "a"]);
    expect(ids(["a", null, null], [])).toEqual([]);
  });
});
