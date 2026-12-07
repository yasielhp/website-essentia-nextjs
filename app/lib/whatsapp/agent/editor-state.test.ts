import { describe, expect, test } from "bun:test";
import {
  baseOf,
  canPublish,
  canRestore,
  canSave,
  checkBody,
  checkNoteText,
  EDITOR_BODY_MAX,
  EDITOR_NOTE_MAX,
  EDITOR_NOTICE_KEYS,
  editorReducer,
  INITIAL_EDITOR,
  isDirty,
  isUnsavedSeed,
  noticeOfRefusal,
  promptInUse,
  publishInput,
  publishSummary,
  restoreInput,
  restoreWarning,
  saveInput,
  testsUnsavedText,
  type EditorAction,
  type EditorState,
} from "./editor-state";
import { MAX_EDITABLE_PROMPT_CHARS } from "./prompt";
import { PROMPT_NOTE_MAX } from "./prompts";
import type { PromptEntry, PromptView } from "./prompts";

const entry = (over: Partial<PromptEntry> = {}): PromptEntry => ({
  id: "id",
  version: 2,
  body: "Texto del borrador",
  status: "draft",
  createdBy: null,
  createdAt: null,
  publishedAt: null,
  note: "Mi nota",
  updatedAt: "2026-12-07T09:00:00.123+00:00",
  saved: true,
  ...over,
});

const view = (over: Partial<PromptView> = {}): PromptView => ({
  draft: entry(),
  published: entry({
    version: 1,
    body: "Texto vivo",
    status: "published",
    note: "Nota viva",
    publishedAt: "2026-12-01T09:00:00.000+00:00",
  }),
  latestVersion: 2,
  working: {
    source: "draft",
    version: 2,
    body: "Texto del borrador",
    note: "Mi nota",
  },
  history: [],
  historyTruncated: false,
  expected: {
    draftVersion: 2,
    draftUpdatedAt: "2026-12-07T09:00:00.123+00:00",
    latestVersion: 2,
  },
  ...over,
});

const seedView = (): PromptView =>
  view({
    draft: entry({
      id: null,
      version: 1,
      body: "Semilla",
      saved: false,
      note: "Seed",
    }),
    published: null,
    latestVersion: 0,
    working: { source: "seed", version: 1, body: "Semilla", note: "Seed" },
    expected: { draftVersion: null, draftUpdatedAt: null, latestVersion: 0 },
  });

const publishedOnly = (): PromptView =>
  view({
    draft: null,
    latestVersion: 1,
    working: {
      source: "published",
      version: 1,
      body: "Texto vivo",
      note: "Nota viva",
    },
    expected: { draftVersion: null, draftUpdatedAt: null, latestVersion: 1 },
  });

const step = (state: EditorState, ...actions: EditorAction[]) =>
  actions.reduce(editorReducer, state);
const loaded = (v: PromptView = view()) =>
  step(INITIAL_EDITOR, { type: "loaded", view: v });

describe("the limits are the server's", () => {
  test("body, note", () => {
    expect(EDITOR_BODY_MAX).toBe(MAX_EDITABLE_PROMPT_CHARS);
    expect(EDITOR_NOTE_MAX).toBe(PROMPT_NOTE_MAX);
  });
});

describe("what the box starts from", () => {
  test("the draft with its note", () => {
    const state = loaded();
    expect(state).toMatchObject({
      phase: "ready",
      text: "Texto del borrador",
      note: "Mi nota",
      stale: false,
    });
    expect(isDirty(state)).toBe(false);
  });

  test("with only a live prompt, its text and NO note (the note is the draft's)", () => {
    const state = loaded(publishedOnly());
    expect(state.text).toBe("Texto vivo");
    expect(state.note).toBe("");
    expect(baseOf(publishedOnly())).toEqual({ body: "Texto vivo", note: "" });
    expect(isDirty(state)).toBe(false);
  });

  test("an empty table opens on the seed, which is not saved", () => {
    const state = loaded(seedView());
    expect(state.text).toBe("Semilla");
    expect(isUnsavedSeed(state.view)).toBe(true);
  });
});

describe("what is unsaved", () => {
  test("typing makes it dirty, typing it back does not, and line endings do not count", () => {
    let state = loaded();
    state = step(state, { type: "edit", text: "Otro" });
    expect(isDirty(state)).toBe(true);
    state = step(state, { type: "edit", text: "Texto del borrador" });
    expect(isDirty(state)).toBe(false);
    state = step(state, { type: "edit", text: "Texto\r\ndel borrador" });
    expect(
      isDirty(
        loaded(
          view({
            working: {
              source: "draft",
              version: 2,
              body: "Texto\ndel borrador",
              note: "Mi nota",
            },
          }),
        ),
      ),
    ).toBe(false);
    expect(isDirty(state)).toBe(true);
    state = step(loaded(), { type: "edit", note: "Otra nota" });
    expect(isDirty(state)).toBe(true);
    // A note's padding is not a change.
    state = step(loaded(), { type: "edit", note: "  Mi nota  " });
    expect(isDirty(state)).toBe(false);
  });

  test("the playground tests the SAVED draft, so unsaved text is said not to be in the test", () => {
    expect(testsUnsavedText(loaded())).toBe(false);
    expect(testsUnsavedText(step(loaded(), { type: "edit", text: "x" }))).toBe(
      true,
    );
    expect(testsUnsavedText(INITIAL_EDITOR)).toBe(false);
  });
});

describe("what each button may do", () => {
  test("Save needs something to save, and a text the server would take", () => {
    expect(canSave(loaded())).toBe(false);
    const edited = (text: string) => step(loaded(), { type: "edit", text });
    expect(canSave(edited("Otro texto"))).toBe(true);
    expect(canSave(edited("   "))).toBe(false);
    expect(canSave(edited("a".repeat(EDITOR_BODY_MAX + 1)))).toBe(false);
    expect(canSave(edited("a".repeat(EDITOR_BODY_MAX)))).toBe(true);
    expect(canSave(edited("mal\u0000texto"))).toBe(false);
    expect(
      canSave(
        step(edited("ok"), {
          type: "edit",
          note: "n".repeat(EDITOR_NOTE_MAX + 1),
        }),
      ),
    ).toBe(false);
    expect(
      canSave(step(edited("ok"), { type: "edit", note: "dos\nlíneas" })),
    ).toBe(false);
  });

  test("the unsaved seed can be saved as it is: it has to be saved before it can be published", () => {
    expect(canSave(loaded(seedView()))).toBe(true);
    expect(canPublish(loaded(seedView()))).toBe(false);
  });

  test("a live prompt with no draft needs a change before it is saved as one", () => {
    expect(canSave(loaded(publishedOnly()))).toBe(false);
    expect(
      canSave(step(loaded(publishedOnly()), { type: "edit", text: "Cambio" })),
    ).toBe(true);
  });

  test("Publish needs a SAVED draft and nothing unsaved", () => {
    expect(canPublish(loaded())).toBe(true);
    expect(canPublish(step(loaded(), { type: "edit", text: "x" }))).toBe(false);
    expect(canPublish(loaded(publishedOnly()))).toBe(false);
    expect(canPublish(INITIAL_EDITOR)).toBe(false);
  });

  test("while a write is in flight, or after the prompt went stale, nothing is pressed", () => {
    const busy = step(step(loaded(), { type: "edit", text: "x" }), {
      type: "begin",
      write: "save",
    });
    expect(busy.busy).toBe("save");
    expect(canSave(busy)).toBe(false);
    expect(
      canPublish(step(loaded(), { type: "begin", write: "publish" })),
    ).toBe(false);
    expect(canRestore(busy)).toBe(false);
    const stale = { ...loaded(), stale: true };
    expect(canSave(step(stale, { type: "edit", text: "x" }))).toBe(false);
    expect(canPublish(stale)).toBe(false);
    expect(canRestore(stale)).toBe(false);
    expect(canRestore(loaded())).toBe(true);
  });
});

describe("what is sent", () => {
  test("a save carries the text, the note (null when blank) and what the screen read, unchanged", () => {
    const state = step(loaded(), {
      type: "edit",
      text: "Nuevo\r\ntexto",
      note: "  ",
    });
    expect(saveInput(state)).toEqual({
      body: "Nuevo\ntexto",
      note: null,
      expected: view().expected,
    });
    expect(
      saveInput(step(loaded(), { type: "edit", note: " Con nota " })).note,
    ).toBe("Con nota");
  });

  test("publish and restore carry the same expectation", () => {
    expect(publishInput(loaded())).toEqual({ expected: view().expected });
    expect(restoreInput(loaded(), 1)).toEqual({
      version: 1,
      expected: view().expected,
    });
  });

  test("with nothing read there is nothing to send", () => {
    expect(() => saveInput(INITIAL_EDITOR)).toThrow();
    expect(() => publishInput(INITIAL_EDITOR)).toThrow();
    expect(() => restoreInput(INITIAL_EDITOR, 1)).toThrow();
  });

  test("what publishing changes is said against the live text; with none live, all of it is new", () => {
    expect(publishSummary(view())).toEqual({
      hasLive: true,
      added: 1,
      removed: 1,
    });
    expect(publishSummary(publishedOnly())).toBeNull();
    expect(publishSummary(seedView())).toBeNull();
    const first = view({ published: null });
    expect(publishSummary(first)).toMatchObject({ hasLive: false, removed: 0 });
  });

  test("restoring says what it will do to what is on screen", () => {
    expect(restoreWarning(loaded())).toEqual({
      archivesDraft: true,
      losesEdits: false,
    });
    expect(restoreWarning(step(loaded(), { type: "edit", text: "x" }))).toEqual(
      {
        archivesDraft: true,
        losesEdits: true,
      },
    );
    expect(restoreWarning(loaded(publishedOnly()))).toEqual({
      archivesDraft: false,
      losesEdits: false,
    });
  });
});

describe("the text as the server will judge it", () => {
  test("body and note", () => {
    expect(checkBody("Hola")).toEqual({ ok: true });
    expect(checkBody("")).toEqual({ ok: false, problem: "empty" });
    expect(checkBody("a".repeat(EDITOR_BODY_MAX + 1))).toEqual({
      ok: false,
      problem: "too_long",
    });
    expect(checkBody("a\u0007b")).toEqual({ ok: false, problem: "characters" });
    expect(checkNoteText("")).toEqual({ ok: true });
    expect(checkNoteText("n".repeat(EDITOR_NOTE_MAX + 1))).toEqual({
      ok: false,
      problem: "too_long",
    });
    expect(checkNoteText("a\nb")).toEqual({ ok: false, problem: "characters" });
  });
});

describe("what an answer becomes", () => {
  const edited = () => step(loaded(), { type: "edit", text: "Cambio" });

  test.each([
    ["save", "saved"],
    ["publish", "published"],
    ["restore", "restored"],
  ] as const)(
    "a %s that landed adopts the view it came back with, clears the box's edits and says %s",
    (write, key) => {
      const next = view({
        draft: entry({
          version: 3,
          body: "Cambio",
          updatedAt: "2026-12-07T10:00:00.456+00:00",
        }),
        latestVersion: 3,
        working: { source: "draft", version: 3, body: "Cambio", note: null },
        expected: {
          draftVersion: 3,
          draftUpdatedAt: "2026-12-07T10:00:00.456+00:00",
          latestVersion: 3,
        },
      });
      const state = step(
        edited(),
        { type: "begin", write },
        { type: "settled", write, reply: { ok: true, view: next } },
      );
      expect(state).toMatchObject({
        phase: "ready",
        text: "Cambio",
        busy: null,
        stale: false,
        notice: { tone: "success", key },
      });
      expect(isDirty(state)).toBe(false);
      // The next write is conditioned on what the server just said.
      expect(
        saveInput(step(state, { type: "edit", text: "Más" })).expected,
      ).toEqual(next.expected);
    },
  );

  test("a stale refusal keeps the person's text, stops writing and says so", () => {
    const state = step(
      edited(),
      { type: "begin", write: "save" },
      { type: "settled", write: "save", reply: { ok: false, error: "stale" } },
    );
    expect(state).toMatchObject({
      text: "Cambio",
      busy: null,
      stale: true,
      notice: { tone: "warning", key: "stale" },
    });
    expect(canSave(state)).toBe(false);
    // Typing again does not wipe the warning.
    expect(step(state, { type: "edit", text: "Cambio 2" }).notice?.key).toBe(
      "stale",
    );
  });

  test("a write nobody answered in time may have landed: the same as stale", () => {
    const state = step(edited(), {
      type: "settled",
      write: "publish",
      reply: { ok: false, error: "timeout" },
    });
    expect(state).toMatchObject({ stale: true, notice: { key: "timeout" } });
    expect(step(edited(), { type: "settledUnknown" })).toMatchObject({
      stale: true,
      busy: null,
      notice: { key: "timeout" },
    });
  });

  test("reloading keeps the text or takes the server's, and lifts the stale mark", () => {
    const stale = step(edited(), {
      type: "settled",
      write: "save",
      reply: { ok: false, error: "stale" },
    });
    const fresh = view({
      draft: entry({ version: 3, body: "De otra pestaña" }),
      latestVersion: 3,
      working: {
        source: "draft",
        version: 3,
        body: "De otra pestaña",
        note: null,
      },
      expected: { draftVersion: 3, draftUpdatedAt: "x", latestVersion: 3 },
    });
    const kept = step(stale, { type: "reloaded", view: fresh, keepText: true });
    expect(kept).toMatchObject({ text: "Cambio", stale: false, notice: null });
    expect(isDirty(kept)).toBe(true);
    expect(saveInput(kept).expected).toEqual(fresh.expected);
    const discarded = step(stale, {
      type: "reloaded",
      view: fresh,
      keepText: false,
    });
    expect(discarded.text).toBe("De otra pestaña");
    expect(isDirty(discarded)).toBe(false);
  });

  test("each refusal has a notice the screen has words for", () => {
    const of = (reply: Parameters<typeof noticeOfRefusal>[0]) =>
      noticeOfRefusal(reply);
    expect(of({ ok: false, error: "no_draft" })).toEqual({
      tone: "error",
      key: "noDraft",
    });
    expect(of({ ok: false, error: "not_found" })).toEqual({
      tone: "error",
      key: "notFound",
    });
    expect(of({ ok: false, error: "forbidden" })).toEqual({
      tone: "error",
      key: "forbidden",
    });
    expect(of({ ok: false, error: "failed" })).toEqual({
      tone: "error",
      key: "failed",
    });
    expect(
      of({ ok: false, error: "invalid", field: "body", reason: "empty" }).key,
    ).toBe("bodyEmpty");
    expect(
      of({ ok: false, error: "invalid", field: "body", reason: "too_long" })
        .key,
    ).toBe("bodyTooLong");
    expect(
      of({ ok: false, error: "invalid", field: "body", reason: "characters" })
        .key,
    ).toBe("bodyCharacters");
    expect(
      of({ ok: false, error: "invalid", field: "note", reason: "too_long" })
        .key,
    ).toBe("noteTooLong");
    expect(
      of({ ok: false, error: "invalid", field: "note", reason: "characters" })
        .key,
    ).toBe("noteCharacters");
    expect(of({ ok: false, error: "invalid", field: "expected" }).key).toBe(
      "invalid",
    );
    for (const key of [
      noticeOfRefusal({ ok: false, error: "stale" }).key,
      noticeOfRefusal({ ok: false, error: "timeout" }).key,
    ]) {
      expect(EDITOR_NOTICE_KEYS).toContain(key);
    }
  });

  test("a read that fails with nothing on screen is a failure; with a view it keeps what it has", () => {
    expect(step(INITIAL_EDITOR, { type: "loadFailed" }).phase).toBe("failed");
    expect(step(loaded(), { type: "loadFailed" }).phase).toBe("ready");
    expect(
      step(INITIAL_EDITOR, { type: "loadFailed" }, { type: "loading" }).phase,
    ).toBe("loading");
  });

  test("the notice goes away when dismissed", () => {
    const state = step(edited(), {
      type: "settled",
      write: "save",
      reply: { ok: false, error: "failed" },
    });
    expect(step(state, { type: "dismiss" }).notice).toBeNull();
  });
});

describe("which text a conversation runs on", () => {
  test("the saved draft, else the live prompt, else the seed, as the server chooses", () => {
    expect(promptInUse(view(), "draft")).toEqual({ kind: "draft", version: 2 });
    expect(promptInUse(publishedOnly(), "draft")).toEqual({
      kind: "published",
      version: 1,
    });
    expect(promptInUse(seedView(), "draft")).toEqual({
      kind: "seed",
      version: 1,
    });
    expect(promptInUse(null, "draft")).toBeNull();
  });

  test("the live prompt alone, and nothing when there is none", () => {
    expect(promptInUse(view(), "published")).toEqual({
      kind: "published",
      version: 1,
    });
    expect(promptInUse(seedView(), "published")).toBeNull();
    expect(promptInUse(view({ published: null }), "published")).toBeNull();
  });
});

describe("a prompt that changed under the editor because of something this screen did", () => {
  const suggested = (): PromptView =>
    view({
      draft: entry({
        version: 3,
        body: "Texto propuesto",
        note: "Suggested from 2 corrections",
      }),
      latestVersion: 3,
      working: {
        source: "draft",
        version: 3,
        body: "Texto propuesto",
        note: "Suggested from 2 corrections",
      },
      expected: {
        draftVersion: 3,
        draftUpdatedAt: "2026-12-07T11:00:00.456+00:00",
        latestVersion: 3,
      },
    });

  test("a box nobody touched takes the new text, with no notice", () => {
    const state = step(loaded(), { type: "refreshed", view: suggested() });
    expect(state).toMatchObject({
      text: "Texto propuesto",
      note: "Suggested from 2 corrections",
      notice: null,
      stale: false,
    });
    expect(isDirty(state)).toBe(false);
  });

  test("a box that was typed in while the model worked KEEPS its text and note, still unsaved against the new view, and says so", () => {
    const typed = step(loaded(), {
      type: "edit",
      text: "Lo que escribía yo",
      note: "Mi nota nueva",
    });
    const state = step(typed, { type: "refreshed", view: suggested() });
    expect(state).toMatchObject({
      text: "Lo que escribía yo",
      note: "Mi nota nueva",
      notice: { tone: "warning", key: "refreshedKept" },
    });
    expect(isDirty(state)).toBe(true);
    // The next write is conditioned on the view just read, not the old one.
    expect(saveInput(state).expected).toEqual(suggested().expected);
    expect(state.view?.draft?.version).toBe(3);
  });

  test("a write in flight stays in flight: its own answer settles it", () => {
    const writing = step(
      loaded(),
      { type: "edit", text: "Guardando esto" },
      { type: "begin", write: "save" },
    );
    expect(step(writing, { type: "refreshed", view: suggested() }).busy).toBe(
      "save",
    );
  });

  test("a prompt that was stale is read again and is no longer stale, text kept if there is any", () => {
    const stale = step(
      loaded(),
      { type: "edit", text: "Mío" },
      { type: "settled", write: "save", reply: { ok: false, error: "stale" } },
    );
    const state = step(stale, { type: "refreshed", view: suggested() });
    expect(state).toMatchObject({ stale: false, text: "Mío" });
  });
});
