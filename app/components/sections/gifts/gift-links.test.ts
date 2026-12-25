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

  test("names a treatment as the booking links do, and only with words of that shape", () => {
    const espira = { serviceId: "manual-therapies", slug: "espira" };
    expect(giftsHref("es", espira)).toBe(
      "/es/regalos?service=manual-therapies&treatment=espira",
    );
    expect(giftsHref("en", espira)).toBe(
      "/gifts?service=manual-therapies&treatment=espira",
    );
    expect(giftsHref("en")).toBe("/gifts");
    expect(giftsHref("en", null)).toBe("/gifts");
    expect(giftsHref("en", { ...espira, slug: "../../etc" })).toBe("/gifts");
    expect(giftsHref("es", { ...espira, slug: "espira&x=1" })).toBe(
      "/es/regalos",
    );
    expect(giftsHref("es", { ...espira, serviceId: "" })).toBe("/es/regalos");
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

  const espira = {
    tierId: TIER,
    serviceId: "manual-therapies",
    slug: "espira",
  };
  const named = (service: unknown, treatment: unknown) =>
    tierFromSearch({ service, treatment }, [espira]);

  test("a treatment is preselected by its service and name, only if it is on offer", () => {
    expect(named("manual-therapies", "espira")).toBe(TIER);
    // Another service's, unknown, or not giftable (off or hidden).
    expect(named("facial-therapies", "espira")).toBeNull();
    expect(named("manual-therapies", "pulse")).toBeNull();
    expect(named(undefined, "espira")).toBeNull();
    expect(named("manual-therapies", ["espira", "pulse"])).toBeNull();
    expect(named(undefined, undefined)).toBeNull();
  });

  test("two that answer to the same words: neither, rather than the wrong one", () => {
    expect(
      tierFromSearch({ service: "manual-therapies", treatment: "espira" }, [
        espira,
        { ...espira, tierId: OTHER },
      ]),
    ).toBeNull();
  });

  test("a link of before, with the id, still opens its treatment", () => {
    expect(tierFromSearch({ tier: TIER }, [espira])).toBe(TIER);
    expect(tierFromSearch({ tier: OTHER }, [espira])).toBeNull();
    expect(tierFromSearch({ tier: "nope" }, [espira])).toBeNull();
    expect(tierFromSearch({ tier: [TIER, OTHER] }, [espira])).toBeNull();
    expect(tierFromSearch({ tier: TIER }, [])).toBeNull();
  });
});
