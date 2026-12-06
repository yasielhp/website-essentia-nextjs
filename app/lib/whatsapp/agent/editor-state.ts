import { diffLines } from "./prompt-diff";
import { checkPlainText } from "./plain-text";
import type { PromptView } from "./prompts";
import type { PromptWriteReply } from "./prompts";

/**
 * The prompt editor of the agent's screen: what it holds, what each button
 * may do, what it sends and what each answer of the server becomes. PURE and
 * client-safe (the screen imports it; of the server's modules only TYPES are
 * taken): the component draws this and presses the buttons.
 *
 * THE SERVER'S VIEW IS THE TRUTH. The editor holds a copy of the text being
 * written and the view the server last answered with (`view`), and every write
 * says which view it was written ON (`view.expected`): the draft's number and
 * `updated_at`, handed back exactly as read, and the highest version seen. A
 * write that lands on any other state is `stale`, nothing is written, and the
 * editor stops writing until it is reloaded (`stale`): the person's text stays
 * on screen, so it can be copied or kept across the reload.
 *
 * WHAT EACH BUTTON ACTS ON. «Guardar borrador» saves the text in the box;
 * «Publicar» puts the SAVED draft live and the playground tests the SAVED
 * draft, never the text in the box, so both are off while there are unsaved
 * changes, and the screen says so. The unsaved seed (an empty table) can be
 * saved as it is (it has to be saved before it can be published) but there is
 * nothing to publish until it has.
 */

/** The limits of the table's CHECKs and of the server's schema. */
export const EDITOR_BODY_MAX = 20_000;
export const EDITOR_NOTE_MAX = 500;

export type EditorWrite = "save" | "publish" | "restore";

/** Every sentence the editor can show about what just happened. */
export const EDITOR_NOTICE_KEYS = [
  "saved",
  "published",
  "restored",
  "stale",
  "refreshedKept",
  "timeout",
  "failed",
  "forbidden",
  "noDraft",
  "notFound",
  "invalid",
  "bodyEmpty",
  "bodyTooLong",
  "bodyCharacters",
  "noteTooLong",
  "noteCharacters",
] as const;
export type EditorNoticeKey = (typeof EDITOR_NOTICE_KEYS)[number];

export type EditorNotice = {
  tone: "success" | "warning" | "error";
  key: EditorNoticeKey;
};

export type EditorState = {
  phase: "loading" | "ready" | "failed";
  /** What the server last said; null until the first read lands. */
  view: PromptView | null;
  text: string;
  note: string;
  /** The write in flight, if any: nothing else is pressed meanwhile. */
  busy: EditorWrite | null;
  notice: EditorNotice | null;
  /** The prompt changed elsewhere: no write may land until it is reloaded. */
  stale: boolean;
};

export const INITIAL_EDITOR: EditorState = {
  phase: "loading",
  view: null,
  text: "",
  note: "",
  busy: null,
  notice: null,
  stale: false,
};

// ---------------------------------------------------------------------------
// What the editor starts from
// ---------------------------------------------------------------------------

/** The text and note the box holds right after a read: the working prompt. */
export function baseOf(view: PromptView): { body: string; note: string } {
  const { working } = view;
  return {
    body: working.body,
    // The note belongs to the draft being written, never to the live version
    // it is a copy of.
    note:
      working.source === "draft" || working.source === "seed"
        ? (working.note ?? "")
        : "",
  };
}

const lf = (text: string) => text.replace(/\r\n?/g, "\n");

/** Whether the box holds something the server does not. */
export function isDirty(state: EditorState): boolean {
  if (!state.view) return false;
  const base = baseOf(state.view);
  return lf(state.text) !== lf(base.body) || state.note.trim() !== base.note;
}

/** The saved draft, or null (the unsaved seed is not one). */
export function savedDraft(view: PromptView | null) {
  return view?.draft?.saved ? view.draft : null;
}

/** An empty table: the editor opens on the seed and nothing was ever saved. */
export function isUnsavedSeed(view: PromptView | null): boolean {
  return view?.working.source === "seed";
}

// ---------------------------------------------------------------------------
// What each button may do
// ---------------------------------------------------------------------------

export type BodyProblem = "empty" | "too_long" | "characters";

/** The text as the server will judge it: plain text, 1 to 20 000 characters. */
export function checkBody(
  text: string,
): { ok: true } | { ok: false; problem: BodyProblem } {
  const checked = checkPlainText(text, {
    max: EDITOR_BODY_MAX,
    multiline: true,
  });
  return checked.ok ? { ok: true } : { ok: false, problem: checked.reason };
}

/** The note as the server will judge it: one line of plain text, at most 500. */
export function checkNoteText(
  text: string,
): { ok: true } | { ok: false; problem: "too_long" | "characters" } {
  const checked = checkPlainText(text, {
    max: EDITOR_NOTE_MAX,
    multiline: false,
    required: false,
  });
  if (checked.ok) return { ok: true };
  return {
    ok: false,
    problem: checked.reason === "too_long" ? "too_long" : "characters",
  };
}

const ready = (state: EditorState) =>
  state.phase === "ready" &&
  state.view !== null &&
  state.busy === null &&
  !state.stale;

export function canSave(state: EditorState): boolean {
  if (!ready(state) || !state.view) return false;
  if (!checkBody(state.text).ok || !checkNoteText(state.note).ok) return false;
  // The seed has to be saved before it can be published, changed or not.
  return isDirty(state) || isUnsavedSeed(state.view);
}

/** Publishing puts the SAVED draft live: it needs one, and nothing unsaved. */
export function canPublish(state: EditorState): boolean {
  return ready(state) && savedDraft(state.view) !== null && !isDirty(state);
}

/** The history is read-only until a version is restored. */
export function canRestore(state: EditorState): boolean {
  return ready(state);
}

/**
 * Whether the playground is testing what the box shows: it tests the SAVED
 * draft, so unsaved changes are not in the test.
 */
export function testsUnsavedText(state: EditorState): boolean {
  return state.phase === "ready" && isDirty(state);
}

// ---------------------------------------------------------------------------
// What is sent
// ---------------------------------------------------------------------------

export function saveInput(state: EditorState) {
  if (!state.view) throw new Error("nothing was read yet");
  return {
    body: lf(state.text),
    note: state.note.trim() === "" ? null : state.note.trim(),
    expected: state.view.expected,
  };
}

export function publishInput(state: EditorState) {
  if (!state.view) throw new Error("nothing was read yet");
  return { expected: state.view.expected };
}

export function restoreInput(state: EditorState, version: number) {
  if (!state.view) throw new Error("nothing was read yet");
  return { version, expected: state.view.expected };
}

/** What publishing changes: how many lines come and go against the live text. */
export function publishSummary(view: PromptView | null): {
  hasLive: boolean;
  added: number;
  removed: number;
} | null {
  const draft = savedDraft(view);
  if (!draft || !view) return null;
  const live = view.published?.body ?? "";
  const diff = diffLines(live, draft.body);
  return {
    hasLive: view.published !== null,
    added: diff.added,
    removed: diff.removed,
  };
}

/** What restoring a version would do to what is on screen. */
export function restoreWarning(state: EditorState): {
  archivesDraft: boolean;
  losesEdits: boolean;
} {
  return {
    archivesDraft: savedDraft(state.view) !== null,
    losesEdits: isDirty(state),
  };
}

// ---------------------------------------------------------------------------
// What an answer becomes
// ---------------------------------------------------------------------------

/** The notice a write that did not land says. */
export function noticeOfRefusal(
  reply: Extract<PromptWriteReply, { ok: false }>,
): EditorNotice {
  switch (reply.error) {
    case "stale":
      return { tone: "warning", key: "stale" };
    case "timeout":
      return { tone: "warning", key: "timeout" };
    case "no_draft":
      return { tone: "error", key: "noDraft" };
    case "not_found":
      return { tone: "error", key: "notFound" };
    case "forbidden":
      return { tone: "error", key: "forbidden" };
    case "invalid": {
      if (reply.field === "body") {
        return {
          tone: "error",
          key:
            reply.reason === "empty"
              ? "bodyEmpty"
              : reply.reason === "too_long"
                ? "bodyTooLong"
                : "bodyCharacters",
        };
      }
      if (reply.field === "note") {
        return {
          tone: "error",
          key: reply.reason === "too_long" ? "noteTooLong" : "noteCharacters",
        };
      }
      return { tone: "error", key: "invalid" };
    }
    default:
      return { tone: "error", key: "failed" };
  }
}

export type EditorAction =
  | { type: "loading" }
  | { type: "loaded"; view: PromptView }
  /**
   * The view was read again after it went stale. `keepText` keeps what the
   * box holds (it is then judged against the new view); otherwise the box
   * takes the server's text.
   */
  | { type: "reloaded"; view: PromptView; keepText: boolean }
  /**
   * The prompt changed under the editor by something this screen did itself
   * (a suggestion saved a new draft) and was read again. THE REDUCER decides
   * what happens to the box, because it sees the state as it is NOW and not as
   * it was when the call began: a box nobody touched takes the server's text;
   * one that was typed in meanwhile keeps its text and note (now judged
   * against the new view, so it is still unsaved) and says so. A write in
   * flight stays in flight: its own answer settles it.
   */
  | { type: "refreshed"; view: PromptView }
  | { type: "loadFailed" }
  | { type: "edit"; text?: string; note?: string }
  | { type: "begin"; write: EditorWrite }
  | { type: "settled"; write: EditorWrite; reply: PromptWriteReply }
  /** A write whose call threw: nobody knows whether it landed. */
  | { type: "settledUnknown" }
  | { type: "dismiss" };

const SUCCESS_KEY: Record<EditorWrite, EditorNoticeKey> = {
  save: "saved",
  publish: "published",
  restore: "restored",
};

function adopt(state: EditorState, view: PromptView): EditorState {
  const base = baseOf(view);
  return {
    ...state,
    phase: "ready",
    view,
    text: base.body,
    note: base.note,
    busy: null,
    stale: false,
  };
}

export function editorReducer(
  state: EditorState,
  action: EditorAction,
): EditorState {
  switch (action.type) {
    case "loading":
      return { ...state, phase: "loading", busy: null };
    case "loaded":
      return { ...adopt(state, action.view), notice: null };
    case "reloaded": {
      const adopted = adopt(state, action.view);
      return {
        ...adopted,
        ...(action.keepText ? { text: state.text, note: state.note } : {}),
        notice: null,
      };
    }
    case "refreshed": {
      const typedIn = isDirty(state);
      const adopted = { ...adopt(state, action.view), busy: state.busy };
      return typedIn
        ? {
            ...adopted,
            text: state.text,
            note: state.note,
            notice: { tone: "warning", key: "refreshedKept" },
          }
        : { ...adopted, notice: null };
    }
    case "loadFailed":
      return { ...state, phase: state.view ? "ready" : "failed", busy: null };
    case "edit":
      return {
        ...state,
        text: action.text ?? state.text,
        note: action.note ?? state.note,
        // Typing again clears what the last write said was wrong, but never
        // the warning that the prompt changed elsewhere.
        notice: state.stale ? state.notice : null,
      };
    case "begin":
      return {
        ...state,
        busy: action.write,
        notice: state.stale ? state.notice : null,
      };
    case "settled": {
      if (action.reply.ok) {
        return {
          ...adopt(state, action.reply.view),
          notice: { tone: "success", key: SUCCESS_KEY[action.write] },
        };
      }
      const notice = noticeOfRefusal(action.reply);
      return {
        ...state,
        busy: null,
        notice,
        // A write nobody answered in time may have landed: what is on screen
        // is out of date until it is read again, as for a stale one.
        stale:
          state.stale ||
          action.reply.error === "stale" ||
          action.reply.error === "timeout",
      };
    }
    case "settledUnknown":
      // The call never answered (a network that dropped, a platform cut): the
      // write may or may not have landed, and the screen says exactly that.
      return {
        ...state,
        busy: null,
        notice: { tone: "warning", key: "timeout" },
        stale: true,
      };
    case "dismiss":
      return { ...state, notice: null };
  }
}

/**
 * Which text a conversation of the playground runs on, said the way the
 * server chooses it (`resolveRunPrompt`): the draft, else the live prompt, else
 * the last text there was, else the seed; or the live prompt alone.
 */
export function promptInUse(
  view: PromptView | null,
  source: "draft" | "published",
): { kind: "draft" | "published" | "latest" | "seed"; version: number } | null {
  if (!view) return null;
  if (source === "published") {
    return view.published
      ? { kind: "published", version: view.published.version }
      : null;
  }
  if (view.draft?.saved) return { kind: "draft", version: view.draft.version };
  if (view.published) {
    return { kind: "published", version: view.published.version };
  }
  if (view.working.source === "seed") {
    return { kind: "seed", version: view.working.version };
  }
  return { kind: "latest", version: view.working.version };
}
