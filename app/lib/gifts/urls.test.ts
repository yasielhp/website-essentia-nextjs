import { describe, expect, test } from "bun:test";
import { giftReturnUrls, giftsPath } from "./urls";

describe("giftReturnUrls", () => {
  test("English is /gifts, Spanish /es/regalos", () => {
    expect(giftsPath("en")).toBe("/gifts");
    expect(giftsPath("es")).toBe("/es/regalos");
  });

  test("success and cancel carry the page's own query", () => {
    expect(giftReturnUrls("es", "https://essentia.test")).toEqual({
      success: "https://essentia.test/es/regalos?gift=thanks",
      cancel: "https://essentia.test/es/regalos?gift=cancelled",
    });
    expect(giftReturnUrls("en", "https://essentia.test")).toEqual({
      success: "https://essentia.test/gifts?gift=thanks",
      cancel: "https://essentia.test/gifts?gift=cancelled",
    });
  });

  test("a trailing slash on the host does not double up", () => {
    expect(giftReturnUrls("en", "https://essentia.test/").success).toBe(
      "https://essentia.test/gifts?gift=thanks",
    );
  });
});
