import { describe, expect, test } from "bun:test";
import { collapseDiff } from "./diff-collapse";
import { diffLines } from "./prompt-diff";

const numbered = (n: number, changed: number[] = []) =>
  Array.from({ length: n }, (_, i) =>
    changed.includes(i) ? `CAMBIADA ${i}` : `línea ${i}`,
  ).join("\n");

describe("what a diff shows of a long text", () => {
  test("a change with two lines around it, and a marker for what is left out", () => {
    const before = numbered(30);
    const after = numbered(30, [15]);
    const segments = collapseDiff(diffLines(before, after).lines);
    expect(segments.map((s) => s.kind)).toEqual(["gap", "lines", "gap"]);
    expect(segments[0]).toEqual({ kind: "gap", count: 13 });
    expect(segments[2]).toEqual({ kind: "gap", count: 12 });
    const shown = segments[1]!;
    if (shown.kind !== "lines") throw new Error("expected lines");
    expect(shown.lines.map((l) => l.kind)).toEqual([
      "same",
      "same",
      "del",
      "add",
      "same",
      "same",
    ]);
  });

  test("changes close together are one block, far apart are two", () => {
    const close = collapseDiff(
      diffLines(numbered(20), numbered(20, [5, 8])).lines,
    );
    expect(close.filter((s) => s.kind === "lines")).toHaveLength(1);
    const far = collapseDiff(
      diffLines(numbered(30), numbered(30, [3, 25])).lines,
    );
    expect(far.filter((s) => s.kind === "lines")).toHaveLength(2);
  });

  test("a change at the very start or end has no marker on that side", () => {
    const first = collapseDiff(
      diffLines(numbered(20), numbered(20, [0])).lines,
    );
    expect(first[0]!.kind).toBe("lines");
    const last = collapseDiff(
      diffLines(numbered(20), numbered(20, [19])).lines,
    );
    expect(last.at(-1)!.kind).toBe("lines");
  });

  test("a text that did not change shows its first lines, never an empty box; no text shows nothing", () => {
    const same = collapseDiff(diffLines(numbered(10), numbered(10)).lines);
    expect(same).toHaveLength(1);
    expect(collapseDiff([])).toEqual([]);
  });

  test("a text that is all new is shown whole", () => {
    const segments = collapseDiff(diffLines("", numbered(5)).lines);
    expect(segments).toHaveLength(1);
    expect(segments[0]).toMatchObject({ kind: "lines" });
  });
});
