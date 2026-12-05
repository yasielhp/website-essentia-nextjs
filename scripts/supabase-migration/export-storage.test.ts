import { describe, expect, test } from "bun:test";
import {
  extractJson,
  parseBuckets,
  parseObjects,
  rowsOf,
  targetPath,
} from "./export-storage";

describe("what the Insforge CLI prints", () => {
  test("JSON with notices around it is still read", () => {
    expect(extractJson('update available\n{"rows":[{"a":1}]}\n')).toEqual({
      rows: [{ a: 1 }],
    });
    expect(extractJson('[{"a":1}]')).toEqual([{ a: 1 }]);
    expect(() => extractJson("No rows returned")).toThrow("no JSON");
  });

  test("rows come from {rows} or a plain array, and nothing else", () => {
    expect(rowsOf({ rows: [{ a: 1 }, 3, null] })).toEqual([{ a: 1 }]);
    expect(rowsOf([{ a: 1 }])).toEqual([{ a: 1 }]);
    expect(() => rowsOf({ nope: 1 })).toThrow("neither an array");
  });
});

describe("rows become a manifest", () => {
  test("a good row passes and a bad one is a problem naming its position", () => {
    const { buckets, problems } = parseBuckets([
      { name: "events", public: true },
      { name: "consents" },
    ]);
    expect(buckets).toEqual([{ name: "events", public: true }]);
    expect(problems[0]).toContain("bucket row 1");
    const o = parseObjects([
      {
        bucket: "events",
        key: "a/b.webp",
        size: "12",
        mime_type: "image/webp",
      },
      { bucket: "events", key: "", size: 1 },
      { bucket: "events", key: "c", size: "x" },
    ]);
    expect(o.objects).toEqual([
      { bucket: "events", key: "a/b.webp", size: 12, mime_type: "image/webp" },
    ]);
    expect(o.problems).toHaveLength(2);
  });
});

describe("a key never leaves its folder", () => {
  const root = "/data/storage";
  test("a normal key lands under bucket/key", () => {
    expect(targetPath(root, "blog", "covers/1779.webp")).toBe(
      "/data/storage/blog/covers/1779.webp",
    );
  });
  test.each([
    ["events", "../x"],
    ["events", "a/../../x"],
    ["events", "/etc/passwd"],
    ["events", "a//b"],
    ["events", "./a"],
    ["events", "a\\b"],
    ["events", "a\0b"],
    ["events", ""],
    ["../up", "k"],
    ["a/b", "k"],
    ["", "k"],
  ])("refuses bucket %j key %j", (bucket, key) => {
    expect(targetPath(root, bucket, key)).toBeNull();
  });
});
