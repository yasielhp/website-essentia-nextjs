import { describe, expect, test } from "bun:test";
import { isInlineType, OPAQUE_TYPE, storedTypeOf } from "./media-types";

describe("the closed list of the files the inbox keeps", () => {
  test("a type on the list keeps its own extension", () => {
    expect(storedTypeOf("image/jpeg")).toEqual({
      mime: "image/jpeg",
      ext: "jpg",
      inline: true,
    });
    expect(storedTypeOf("audio/ogg; codecs=opus")).toMatchObject({
      mime: "audio/ogg",
      ext: "ogg",
    });
    expect(storedTypeOf("APPLICATION/PDF")).toMatchObject({ ext: "pdf" });
  });

  test("the first candidate that is on the list decides", () => {
    expect(storedTypeOf(null, "text/html", "image/png")).toMatchObject({
      mime: "image/png",
    });
    expect(storedTypeOf(undefined, undefined, "audio/mp4")).toMatchObject({
      ext: "m4a",
    });
  });

  test("anything else is opaque bytes: a page, a script, an image that can carry one, or no type at all", () => {
    for (const mime of [
      "text/html",
      "image/svg+xml",
      "application/javascript",
      "application/xhtml+xml",
      "application/x-msdownload",
      "",
      null,
      undefined,
      "constructor",
      "__proto__",
    ]) {
      expect(storedTypeOf(mime)).toEqual({
        mime: OPAQUE_TYPE,
        ext: "bin",
        inline: false,
      });
    }
  });

  test("only what a browser can draw without running anything is shown in the page", () => {
    for (const mime of ["image/jpeg", "image/png", "audio/ogg", "video/mp4"]) {
      expect(isInlineType(mime)).toBe(true);
    }
    for (const mime of [
      "text/plain",
      "application/msword",
      "image/svg+xml",
      OPAQUE_TYPE,
      null,
      "toString",
    ]) {
      expect(isInlineType(mime)).toBe(false);
    }
  });
});
