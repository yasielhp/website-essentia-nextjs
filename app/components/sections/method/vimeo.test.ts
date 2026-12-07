import { describe, expect, test } from "bun:test";
import { METHOD_VIDEO_VIMEO_ID } from "@/constants/method";
import { vimeoEmbedSrc } from "./vimeo";

describe("the address of the method's video", () => {
  test("a number is a Vimeo player that starts when it is pressed", () => {
    expect(vimeoEmbedSrc("1079094689")).toBe(
      "https://player.vimeo.com/video/1079094689?autoplay=1&badge=0&autopause=0&title=0&byline=0&portrait=0",
    );
  });

  test("a video that is not public carries its hash, first", () => {
    expect(vimeoEmbedSrc("1079094689?h=b7ca743ee7")).toBe(
      "https://player.vimeo.com/video/1079094689?h=b7ca743ee7&autoplay=1&badge=0&autopause=0&title=0&byline=0&portrait=0",
    );
  });

  test("no video is no address", () => {
    expect(vimeoEmbedSrc(null)).toBeNull();
    expect(vimeoEmbedSrc("")).toBeNull();
    expect(vimeoEmbedSrc("   ")).toBeNull();
  });

  test("anything that is not one of the two shapes is read as no video, never put in a page", () => {
    for (const value of [
      "https://vimeo.com/1079094689",
      "https://evil.example/1079094689",
      "1079094689/../../x",
      "1079094689?h=zz",
      "1079094689?h=b7ca743ee7&autoplay=0",
      '1079094689"><script>',
      "abc",
      "12345",
    ]) {
      expect(`${value}: ${vimeoEmbedSrc(value)}`).toBe(`${value}: null`);
    }
  });

  test("there is no video yet: the slot shows the photo", () => {
    expect(METHOD_VIDEO_VIMEO_ID).toBeNull();
  });
});
