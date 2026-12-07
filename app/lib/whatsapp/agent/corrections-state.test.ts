import { describe, expect, test } from "bun:test";
import {
  chosen,
  DEFAULT_FILTERS,
  INITIAL_LIST,
  isCorrection,
  listInput,
  listReducer,
  matchesFilters,
  MAX_SELECTED,
  PAGE_SIZE,
  pruneSelection,
  rerunBlock,
  rerunTarget,
  suggestBlock,
  suggestLeavesPromptStale,
  suggestTone,
  toggleSelection,
  type ListState,
} from "./corrections-state";
import {
  editorReducer,
  INITIAL_EDITOR,
  type EditorState,
} from "./editor-state";
import type { FeedbackListItem } from "./feedback";
import type { PromptView } from "./prompts";

const item = (
  id: string,
  over: Partial<FeedbackListItem> = {},
): FeedbackListItem => ({
  id,
  sessionId: "s",
  messageIndex: 1,
  rating: "bad",
  expectedText: "Debía decir X.",
  reason: null,
  note: null,
  promptVersion: 1,
  source: "playground",
  status: "open",
  createdBy: "u",
  mine: true,
  createdAt: "2026-12-07T10:00:00.000Z",
  agentText: "dijo Y",
  clientText: "pregunta",
  contextLines: 2,
  ...over,
});

describe("what is listed", () => {
  test("it opens on the corrections still to be dealt with", () => {
    expect(DEFAULT_FILTERS).toEqual({ status: "open", rating: "bad" });
    expect(listInput(DEFAULT_FILTERS)).toEqual({
      status: "open",
      rating: "bad",
      limit: PAGE_SIZE,
    });
  });

  test("every status is the empty filter, and a next page carries its mark", () => {
    expect(
      listInput({ status: "all", rating: "all" }, "2026-12-07T09:00:00.000Z"),
    ).toEqual({
      rating: "all",
      limit: PAGE_SIZE,
      before: "2026-12-07T09:00:00.000Z",
    });
    expect(listInput({ status: "resolved", rating: "good" })).toEqual({
      status: "resolved",
      rating: "good",
      limit: PAGE_SIZE,
    });
  });

  test("a rating stays in the list while it matches the filter", () => {
    expect(
      matchesFilters({ status: "open", rating: "bad" }, DEFAULT_FILTERS),
    ).toBe(true);
    expect(
      matchesFilters({ status: "resolved", rating: "bad" }, DEFAULT_FILTERS),
    ).toBe(false);
    expect(
      matchesFilters({ status: "open", rating: "good" }, DEFAULT_FILTERS),
    ).toBe(false);
    expect(
      matchesFilters(
        { status: "dismissed", rating: "good" },
        { status: "all", rating: "all" },
      ),
    ).toBe(true);
  });
});

describe("the list", () => {
  const ready = (
    items: FeedbackListItem[],
    nextBefore: string | null = null,
  ): ListState => ({
    ...INITIAL_LIST,
    phase: "ready",
    items,
    nextBefore,
  });

  test("changing the filter empties the list and asks again; the same filter is nothing", () => {
    const state = ready([item("a")]);
    expect(
      listReducer(state, { type: "filters", filters: DEFAULT_FILTERS }),
    ).toBe(state);
    const next = listReducer(state, {
      type: "filters",
      filters: { status: "resolved", rating: "bad" },
    });
    expect(next).toMatchObject({
      phase: "loading",
      items: [],
      nextBefore: null,
    });
  });

  test("the answer to a question asked under another filter is thrown away", () => {
    const state = listReducer(ready([]), {
      type: "filters",
      filters: { status: "resolved", rating: "bad" },
    });
    const stale = listReducer(state, {
      type: "loaded",
      filters: DEFAULT_FILTERS,
      items: [item("late")],
      nextBefore: null,
    });
    expect(stale).toBe(state);
    expect(
      listReducer(state, { type: "failed", filters: DEFAULT_FILTERS }),
    ).toBe(state);
  });

  test("a page, a failure to read, and a next page that is added once", () => {
    let state: ListState = { ...INITIAL_LIST };
    state = listReducer(state, {
      type: "loaded",
      filters: DEFAULT_FILTERS,
      items: [item("a"), item("b")],
      nextBefore: "mark",
    });
    expect(state).toMatchObject({ phase: "ready", nextBefore: "mark" });
    state = listReducer(state, { type: "moreStart" });
    expect(state.more).toBe("loading");
    state = listReducer(state, {
      type: "moreFailed",
      filters: DEFAULT_FILTERS,
    });
    expect(state.more).toBe("failed");
    state = listReducer(state, { type: "moreStart" });
    state = listReducer(state, {
      type: "moreLoaded",
      filters: DEFAULT_FILTERS,
      items: [item("b"), item("c")],
      nextBefore: null,
    });
    expect(state.items.map((i) => i.id)).toEqual(["a", "b", "c"]);
    expect(state).toMatchObject({ more: "idle", nextBefore: null });
    expect(
      listReducer(state, { type: "failed", filters: DEFAULT_FILTERS }).phase,
    ).toBe("failed");
    expect(listReducer(state, { type: "retry" })).toMatchObject({
      phase: "loading",
      items: [],
    });
  });

  test("a correction resolved leaves the open list; under «all» it stays with its new status", () => {
    const state = ready([item("a"), item("b")]);
    const summary = { ...item("a"), status: "resolved" as const };
    expect(
      listReducer(state, { type: "statusChanged", summary }).items.map(
        (i) => i.id,
      ),
    ).toEqual(["b"]);
    const all: ListState = {
      ...state,
      filters: { status: "all", rating: "bad" },
    };
    const next = listReducer(all, { type: "statusChanged", summary });
    expect(next.items.map((i) => [i.id, i.status])).toEqual([
      ["a", "resolved"],
      ["b", "open"],
    ]);
  });
});

describe("the choice", () => {
  test("it is toggled, in the order it was made", () => {
    let selected: string[] = [];
    selected = toggleSelection(selected, "a");
    selected = toggleSelection(selected, "b");
    expect(selected).toEqual(["a", "b"]);
    expect(toggleSelection(selected, "a")).toEqual(["b"]);
  });

  test("past the maximum, nothing more is added, but one can still be taken off", () => {
    const full = Array.from({ length: MAX_SELECTED }, (_, i) => `id-${i}`);
    expect(toggleSelection(full, "one-more")).toEqual(full);
    expect(toggleSelection(full, "id-3")).toHaveLength(MAX_SELECTED - 1);
    expect(MAX_SELECTED).toBe(10);
  });

  test("what the list no longer holds is dropped, and the chosen come back as items", () => {
    const items = [item("a"), item("b")];
    expect(pruneSelection(["b", "gone", "a"], items)).toEqual(["b", "a"]);
    expect(chosen(["b", "gone", "a"], items).map((i) => i.id)).toEqual([
      "b",
      "a",
    ]);
  });

  test("only a «Mal» with something said is a correction", () => {
    expect(isCorrection(item("a"))).toBe(true);
    expect(
      isCorrection(item("a", { rating: "good", expectedText: null })),
    ).toBe(false);
    expect(isCorrection(item("a", { expectedText: "  " }))).toBe(false);
  });
});

const view = (over: Partial<PromptView> = {}): PromptView =>
  ({
    draft: {
      id: "d",
      version: 2,
      body: "Borrador",
      status: "draft",
      createdBy: null,
      createdAt: null,
      publishedAt: null,
      note: null,
      updatedAt: "t",
      saved: true,
    },
    published: {
      id: "p",
      version: 1,
      body: "Vivo",
      status: "published",
      createdBy: null,
      createdAt: null,
      publishedAt: "t",
      note: null,
      updatedAt: "t",
      saved: true,
    },
    latestVersion: 2,
    working: { source: "draft", version: 2, body: "Borrador", note: null },
    history: [],
    historyTruncated: false,
    expected: { draftVersion: 2, draftUpdatedAt: "t", latestVersion: 2 },
    ...over,
  }) as PromptView;

const editorWith = (
  v: PromptView,
  then: (s: EditorState) => EditorState = (s) => s,
) => then(editorReducer(INITIAL_EDITOR, { type: "loaded", view: v }));

describe("what «Sugerir un cambio» needs", () => {
  const base = (over: Partial<Parameters<typeof suggestBlock>[0]> = {}) => ({
    chosen: [item("a")],
    editor: editorWith(view()),
    configured: true,
    busy: false,
    ...over,
  });

  test("it can begin with corrections chosen and the saved prompt read", () => {
    expect(suggestBlock(base())).toBeNull();
  });

  test("each thing that stops it is named", () => {
    expect(suggestBlock(base({ configured: false }))).toBe("not_configured");
    expect(suggestBlock(base({ busy: true }))).toBe("busy");
    expect(suggestBlock(base({ chosen: [] }))).toBe("none_selected");
    expect(
      suggestBlock(
        base({
          chosen: [
            item("a"),
            item("b", { rating: "good", expectedText: null }),
          ],
        }),
      ),
    ).toBe("only_corrections");
    expect(suggestBlock(base({ editor: INITIAL_EDITOR }))).toBe(
      "prompt_not_loaded",
    );
    expect(
      suggestBlock(
        base({ editor: editorWith(view(), (s) => ({ ...s, stale: true })) }),
      ),
    ).toBe("prompt_stale");
    expect(
      suggestBlock(
        base({
          editor: editorWith(view(), (s) =>
            editorReducer(s, { type: "edit", text: "Cambiado a medias" }),
          ),
        }),
      ),
    ).toBe("unsaved_prompt");
  });

  test("an error that leaves the prompt out of date says so", () => {
    expect(suggestLeavesPromptStale("stale")).toBe(true);
    expect(suggestLeavesPromptStale("timeout")).toBe(true);
    expect(suggestLeavesPromptStale("refused")).toBe(false);
    expect(suggestTone("stale")).toBe("warning");
    expect(suggestTone("refused")).toBe("error");
  });
});

describe("what «Repetir con el borrador» needs", () => {
  const base = {
    chosen: [item("a")],
    configured: true,
    busy: false,
    running: false,
  };
  test("it can begin with something chosen, and each block is named", () => {
    expect(rerunBlock(base)).toBeNull();
    expect(rerunBlock({ ...base, configured: false })).toBe("not_configured");
    expect(rerunBlock({ ...base, running: true })).toBe("running");
    expect(rerunBlock({ ...base, busy: true })).toBe("busy");
    expect(rerunBlock({ ...base, chosen: [] })).toBe("none_selected");
    // A «Bien» can be repeated too.
    expect(
      rerunBlock({
        ...base,
        chosen: [item("a", { rating: "good", expectedText: null })],
      }),
    ).toBeNull();
  });

  test("it says what the repetition is tried on, in the playground's own order", () => {
    expect(rerunTarget(INITIAL_EDITOR)).toBe("unknown");
    expect(rerunTarget(editorWith(view()))).toBe("draft");
    expect(
      rerunTarget(
        editorWith(
          view({
            draft: null,
            working: {
              source: "published",
              version: 1,
              body: "Vivo",
              note: null,
            },
          }),
        ),
      ),
    ).toBe("published");
    expect(
      rerunTarget(
        editorWith(
          view({
            draft: { ...view().draft!, saved: false },
            published: null,
            working: {
              source: "seed",
              version: 1,
              body: "Semilla",
              note: null,
            },
          }),
        ),
      ),
    ).toBe("seed");
  });
});
