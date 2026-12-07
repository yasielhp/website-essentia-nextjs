import type { DiffLine } from "./prompt-diff";

/**
 * What a diff shows of a long text: the lines that changed with a few of their
 * neighbours, and a marker where a run of unchanged lines was left out. PURE and
 * client-safe (the screen imports it). A prompt can be thousands of lines and a
 * change is usually a handful: the person reads the change, not the whole text.
 */

export const DIFF_CONTEXT = 2;

export type DiffSegment =
  | { kind: "lines"; lines: DiffLine[] }
  /** `count` unchanged lines that are not shown. */
  | { kind: "gap"; count: number };

export function collapseDiff(
  lines: readonly DiffLine[],
  context: number = DIFF_CONTEXT,
): DiffSegment[] {
  if (lines.length === 0) return [];
  // A line is shown when it changed, or is near one that did.
  const shown = new Array<boolean>(lines.length).fill(false);
  lines.forEach((line, i) => {
    if (line.kind === "same") return;
    for (
      let j = Math.max(0, i - context);
      j <= Math.min(lines.length - 1, i + context);
      j++
    ) {
      shown[j] = true;
    }
  });
  // Nothing changed: the text is shown as it is, short, so it is not an empty box.
  if (!shown.some(Boolean)) {
    return [
      { kind: "lines", lines: lines.slice(0, context * 2 + 1) as DiffLine[] },
    ];
  }
  const out: DiffSegment[] = [];
  let i = 0;
  while (i < lines.length) {
    const start = i;
    const visible = shown[i]!;
    while (i < lines.length && shown[i] === visible) i++;
    if (visible) {
      out.push({ kind: "lines", lines: lines.slice(start, i) as DiffLine[] });
    } else {
      out.push({ kind: "gap", count: i - start });
    }
  }
  return out;
}
