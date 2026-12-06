import { describe, expect, test } from "bun:test";
import { diffLines, MAX_DIFF_CELLS, type DiffLine } from "./prompt-diff";

const kinds = (lines: DiffLine[]) =>
  lines.map((line) => `${line.kind[0]}:${line.text}`);

/** Rebuilds both texts from the diff: what a correct diff must give back. */
function rebuild(lines: DiffLine[]) {
  return {
    before: lines
      .filter((line) => line.kind !== "add")
      .map((line) => line.text),
    after: lines.filter((line) => line.kind !== "del").map((line) => line.text),
  };
}

describe("diffLines", () => {
  test("identical texts are all `same`, with their line numbers", () => {
    const diff = diffLines("a\nb\nc", "a\nb\nc");
    expect(kinds(diff.lines)).toEqual(["s:a", "s:b", "s:c"]);
    expect(diff.lines.map((line) => [line.oldLine, line.newLine])).toEqual([
      [1, 1],
      [2, 2],
      [3, 3],
    ]);
    expect(diff).toMatchObject({ added: 0, removed: 0, coarse: false });
  });

  test("two empty texts have no lines at all", () => {
    expect(diffLines("", "")).toEqual({
      lines: [],
      added: 0,
      removed: 0,
      coarse: false,
    });
  });

  test("an empty older text is all additions, and an empty newer one all removals", () => {
    expect(kinds(diffLines("", "x\ny").lines)).toEqual(["a:x", "a:y"]);
    expect(kinds(diffLines("x\ny", "").lines)).toEqual(["d:x", "d:y"]);
    expect(diffLines("", "x\ny")).toMatchObject({ added: 2, removed: 0 });
    expect(diffLines("x\ny", "")).toMatchObject({ added: 0, removed: 2 });
  });

  test("a changed line is the old one removed and the new one added, in that order", () => {
    const diff = diffLines("one\ntwo\nthree", "one\n2\nthree");
    expect(kinds(diff.lines)).toEqual(["s:one", "d:two", "a:2", "s:three"]);
    expect(diff).toMatchObject({ added: 1, removed: 1 });
    const removed = diff.lines.find((line) => line.kind === "del")!;
    const added = diff.lines.find((line) => line.kind === "add")!;
    expect([removed.oldLine, removed.newLine]).toEqual([2, null]);
    expect([added.oldLine, added.newLine]).toEqual([null, 2]);
  });

  test("a line inserted in the middle keeps the rest aligned", () => {
    const diff = diffLines("a\nb\nc\nd", "a\nb\nNEW\nc\nd");
    expect(kinds(diff.lines)).toEqual(["s:a", "s:b", "a:NEW", "s:c", "s:d"]);
    const c = diff.lines.find((line) => line.text === "c")!;
    expect([c.oldLine, c.newLine]).toEqual([3, 4]);
  });

  test("two edits far apart are found as two edits, not one big block", () => {
    const before = ["a", "b", "c", "d", "e", "f"].join("\n");
    const after = ["a", "B", "c", "d", "E", "f"].join("\n");
    const diff = diffLines(before, after);
    expect(diff).toMatchObject({ added: 2, removed: 2, coarse: false });
    expect(kinds(diff.lines)).toEqual([
      "s:a",
      "d:b",
      "a:B",
      "s:c",
      "s:d",
      "d:e",
      "a:E",
      "s:f",
    ]);
  });

  test("a moved block is a removal and an addition, never lost", () => {
    const diff = diffLines("a\nb\nc\nd", "c\nd\na\nb");
    const { before, after } = rebuild(diff.lines);
    expect(before).toEqual(["a", "b", "c", "d"]);
    expect(after).toEqual(["c", "d", "a", "b"]);
  });

  test("Windows line endings read as the same lines", () => {
    expect(diffLines("a\r\nb", "a\nb")).toMatchObject({
      added: 0,
      removed: 0,
    });
  });

  test("a blank line is a line", () => {
    const diff = diffLines("a\n\nb", "a\nb");
    expect(kinds(diff.lines)).toEqual(["s:a", "d:", "s:b"]);
  });

  test("whatever the inputs, both texts can be rebuilt from the result", () => {
    // A small deterministic generator: no flakiness, many shapes.
    let seed = 12345;
    const next = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed;
    };
    const words = ["alpha", "beta", "gamma", "delta", ""];
    const text = () =>
      Array.from(
        { length: next() % 12 },
        () => words[next() % words.length]!,
      ).join("\n");
    for (let run = 0; run < 200; run++) {
      const before = text();
      const after = text();
      const diff = diffLines(before, after);
      const { before: rebuiltBefore, after: rebuiltAfter } = rebuild(
        diff.lines,
      );
      expect(rebuiltBefore.join("\n")).toBe(
        before === "" ? "" : before.replace(/\r\n?/g, "\n"),
      );
      expect(rebuiltAfter.join("\n")).toBe(
        after === "" ? "" : after.replace(/\r\n?/g, "\n"),
      );
    }
  });

  test("past the cell cap the middle is shown as all removed then all added, and says so", () => {
    const before = Array.from({ length: 40 }, (_, i) => `old ${i}`).join("\n");
    const after = Array.from({ length: 40 }, (_, i) => `new ${i}`).join("\n");
    const diff = diffLines(before, after, { maxCells: 100 });
    expect(diff.coarse).toBe(true);
    expect(diff).toMatchObject({ added: 40, removed: 40 });
    expect(diff.lines.slice(0, 40).every((line) => line.kind === "del")).toBe(
      true,
    );
    expect(diff.lines.slice(40).every((line) => line.kind === "add")).toBe(
      true,
    );
    // Nothing is hidden: both texts are still all there.
    const { before: b, after: a } = rebuild(diff.lines);
    expect(b.join("\n")).toBe(before);
    expect(a.join("\n")).toBe(after);
  });

  test("the common head and tail are trimmed before the cap is judged", () => {
    const common = Array.from({ length: 2000 }, (_, i) => `same ${i}`);
    const before = [...common, "x", ...common].join("\n");
    const after = [...common, "y", ...common].join("\n");
    const diff = diffLines(before, after);
    expect(diff.coarse).toBe(false);
    expect(diff).toMatchObject({ added: 1, removed: 1 });
    expect(diff.lines).toHaveLength(2 * 2000 + 2);
  });

  test("a body of the maximum size in thousands of short lines comes back at once", () => {
    // 20 000 characters of "a\n" is 10 000 lines: a full table would be 10^8
    // cells. The cap makes it a coarse diff instead of a frozen tab.
    const before = "a\n".repeat(10_000);
    const after = "b\n".repeat(10_000);
    const started = performance.now();
    const diff = diffLines(before, after);
    expect(performance.now() - started).toBeLessThan(500);
    expect(diff.coarse).toBe(true);
    expect(MAX_DIFF_CELLS).toBeLessThan(10_000 * 10_000);
  });
});
