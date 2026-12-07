import { describe, expect, test } from "bun:test";
import { routing } from "../../../../i18n/routing";
import {
  giftsHref,
  giftsPath,
  isTierId,
  noticeFromSearch,
  tierFromSearch,
} from "./gift-links";

const TIER = "5b0a6a0e-3f3b-4c53-8f4e-0c7f0a1d2b3c";
const OTHER = "9d1c7f2e-1a4b-4e8a-9a55-6b2d3c4e5f60";

describe("the gifts page's address", () => {
  test("is the one routing gives it, in each language", () => {
    const entry = routing.pathnames["/gifts"];
    expect(entry).toEqual({ en: "/gifts", es: "/regalos" });
    expect(giftsPath("en")).toBe("/gifts");
    expect(giftsPath("es")).toBe("/es/regalos");
  });

  test("carries a treatment only when it is shaped like an id", () => {
    expect(giftsHref("es", TIER)).toBe(`/es/regalos?tier=${TIER}`);
    expect(giftsHref("en", TIER)).toBe(`/gifts?tier=${TIER}`);
    expect(giftsHref("en")).toBe("/gifts");
    expect(giftsHref("en", null)).toBe("/gifts");
    expect(giftsHref("en", "../../etc")).toBe("/gifts");
    expect(giftsHref("es", `${TIER}&x=1`)).toBe("/es/regalos");
  });

  test("isTierId accepts ids and nothing else", () => {
    expect(isTierId(TIER)).toBe(true);
    expect(isTierId(TIER.toUpperCase())).toBe(true);
    expect(isTierId("")).toBe(false);
    expect(isTierId(`${TIER} `)).toBe(false);
    expect(isTierId(undefined)).toBe(false);
    expect(isTierId([TIER])).toBe(false);
  });
});

describe("what the address says", () => {
  test("only the two words of the checkout's return are notices", () => {
    expect(noticeFromSearch("thanks")).toBe("thanks");
    expect(noticeFromSearch("cancelled")).toBe("cancelled");
    expect(noticeFromSearch("Thanks")).toBeNull();
    expect(noticeFromSearch("<script>")).toBeNull();
    expect(noticeFromSearch(["thanks", "cancelled"])).toBeNull();
    expect(noticeFromSearch(undefined)).toBeNull();
  });

  test("a treatment is preselected only if it is on offer", () => {
    const offered = [{ tierId: TIER }];
    expect(tierFromSearch(TIER, offered)).toBe(TIER);
    // Shaped like an id, but not giftable (off, hidden or unknown).
    expect(tierFromSearch(OTHER, offered)).toBeNull();
    expect(tierFromSearch("nope", offered)).toBeNull();
    expect(tierFromSearch([TIER, OTHER], offered)).toBeNull();
    expect(tierFromSearch(undefined, offered)).toBeNull();
    expect(tierFromSearch(TIER, [])).toBeNull();
  });
});
