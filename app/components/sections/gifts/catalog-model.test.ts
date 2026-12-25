import { describe, expect, test } from "bun:test";
import {
  groupsPresent,
  pickHomeGifts,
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
