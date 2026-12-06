/**
 * A line diff of two versions of the editable prompt, for the history panel.
 *
 * PURE AND IMPORT-FREE on purpose: the screen imports this file, and the
 * prompt's server module (`prompts.ts`) pulls in the admin client and the auth
 * guard, which must never reach a browser bundle.
 *
 * The cost is capped. A prompt is at most 20 000 characters, so a worst case of
 * thousands of one-character lines would make a full LCS table of millions of
 * cells and freeze a tab. The common head and tail are trimmed first (an edit
 * is almost always in the middle), and what is left is compared line by line
 * only while the table stays under `MAX_DIFF_CELLS`; above it the middle is
 * shown as everything removed and everything added (`coarse: true`), which is
 * wrong in the small and right in the large: nothing is hidden.
 */

export type DiffKind = "same" | "add" | "del";

export type DiffLine = {
  kind: DiffKind;
  text: string;
  /** 1-based line in the older text; null for an added line. */
  oldLine: number | null;
  /** 1-based line in the newer text; null for a removed line. */
  newLine: number | null;
};

export type LineDiff = {
  lines: DiffLine[];
  added: number;
  removed: number;
  /** The middle was too big to compare line by line. */
  coarse: boolean;
};

/** Cells of the LCS table (`(n + 1) * (m + 1)`) that are still compared exactly. */
export const MAX_DIFF_CELLS = 250_000;

const toLines = (text: string): string[] =>
  text === "" ? [] : text.replace(/\r\n?/g, "\n").split("\n");

export function diffLines(
  before: string,
  after: string,
  options: { maxCells?: number } = {},
): LineDiff {
  const maxCells = options.maxCells ?? MAX_DIFF_CELLS;
  const a = toLines(before);
  const b = toLines(after);

  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (
    tail < a.length - head &&
    tail < b.length - head &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  ) {
    tail++;
  }
  const midA = a.slice(head, a.length - tail);
  const midB = b.slice(head, b.length - tail);

  const lines: DiffLine[] = [];
  for (let i = 0; i < head; i++) {
    lines.push({ kind: "same", text: a[i]!, oldLine: i + 1, newLine: i + 1 });
  }

  let coarse = false;
  const cells = (midA.length + 1) * (midB.length + 1);
  if (midA.length === 0 || midB.length === 0) {
    // Nothing to match: a pure insertion or a pure deletion.
    pushBlock(lines, midA, midB, head);
  } else if (cells > maxCells) {
    coarse = true;
    pushBlock(lines, midA, midB, head);
  } else {
    pushLcs(lines, midA, midB, head);
  }

  for (let i = 0; i < tail; i++) {
    const oldAt = a.length - tail + i;
    const newAt = b.length - tail + i;
    lines.push({
      kind: "same",
      text: a[oldAt]!,
      oldLine: oldAt + 1,
      newLine: newAt + 1,
    });
  }

  let added = 0;
  let removed = 0;
  for (const line of lines) {
    if (line.kind === "add") added++;
    else if (line.kind === "del") removed++;
  }
  return { lines, added, removed, coarse };
}

/** All of `removed`, then all of `added`: the shape of a replaced block. */
function pushBlock(
  out: DiffLine[],
  removed: string[],
  added: string[],
  offset: number,
): void {
  removed.forEach((text, i) =>
    out.push({ kind: "del", text, oldLine: offset + i + 1, newLine: null }),
  );
  added.forEach((text, i) =>
    out.push({ kind: "add", text, oldLine: null, newLine: offset + i + 1 }),
  );
}

/** The exact line diff of two short blocks, by longest common subsequence. */
function pushLcs(
  out: DiffLine[],
  a: string[],
  b: string[],
  offset: number,
): void {
  const width = b.length + 1;
  // lcs[i * width + j]: the longest common run of a[i..] and b[j..].
  const lcs = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i * width + j] =
        a[i] === b[j]
          ? lcs[(i + 1) * width + j + 1]! + 1
          : Math.max(lcs[(i + 1) * width + j]!, lcs[i * width + j + 1]!);
    }
  }

  let i = 0;
  let j = 0;
  // Removals before additions where both are possible: a changed line reads
  // as "this went, that came".
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      out.push({
        kind: "same",
        text: a[i]!,
        oldLine: offset + i + 1,
        newLine: offset + j + 1,
      });
      i++;
      j++;
    } else if (
      i < a.length &&
      (j === b.length || lcs[(i + 1) * width + j]! >= lcs[i * width + j + 1]!)
    ) {
      out.push({
        kind: "del",
        text: a[i]!,
        oldLine: offset + i + 1,
        newLine: null,
      });
      i++;
    } else {
      out.push({
        kind: "add",
        text: b[j]!,
        oldLine: null,
        newLine: offset + j + 1,
      });
      j++;
    }
  }
}
