import { isDirty, savedDraft, type EditorState } from "./editor-state";
import type { FeedbackListItem, FeedbackSummary } from "./feedback";
import type { KnownSuggestError } from "./route-client";

/**
 * The «Correcciones» screen: which ratings are listed, which are chosen, what
 * the two things that use the choice («Sugerir un cambio» and «Repetir con el
 * borrador») need before they may begin, and what each answer becomes. PURE
 * and client-safe (the screen imports it; of the server's modules only TYPES
 * are taken).
 *
 * A CORRECTION IS A «MAL» WITH WHAT SHOULD HAVE BEEN SAID. The list shows those
 * by default, and the «Bien» ones can be listed too: they are not corrections
 * but they are conversations worth repeating (the check that something fixed
 * did not spoil an answer that was right). Only a «Mal» can be the source of a
 * suggestion; either can be repeated. Nothing here applies a correction: a
 * person reads them and edits the prompt, or asks for a suggestion, which is
 * only ever a draft.
 */

export type StatusFilter = "open" | "resolved" | "dismissed" | "all";
export type RatingFilter = "bad" | "good" | "all";

export type CorrectionFilters = {
  status: StatusFilter;
  rating: RatingFilter;
};

/** What is listed when the screen opens: the corrections still to be dealt with. */
export const DEFAULT_FILTERS: CorrectionFilters = {
  status: "open",
  rating: "bad",
};

export const STATUS_FILTERS: readonly StatusFilter[] = [
  "open",
  "resolved",
  "dismissed",
  "all",
];
export const RATING_FILTERS: readonly RatingFilter[] = ["bad", "good", "all"];

/** Ratings a page of the list holds. */
export const PAGE_SIZE = 20;
/** Ratings one suggestion or one repetition may take: the same ten as the server's. */
export const MAX_SELECTED = 10;

/** What `listAgentFeedback` takes for a filter (and the page after `before`). */
export function listInput(filters: CorrectionFilters, before?: string | null) {
  return {
    ...(filters.status === "all" ? {} : { status: filters.status }),
    rating: filters.rating,
    limit: PAGE_SIZE,
    ...(before ? { before } : {}),
  };
}

// ---------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------

export type ListState = {
  phase: "loading" | "ready" | "failed";
  filters: CorrectionFilters;
  items: FeedbackListItem[];
  nextBefore: string | null;
  /** A next page is being read, or could not be. */
  more: "idle" | "loading" | "failed";
};

export const INITIAL_LIST: ListState = {
  phase: "loading",
  filters: DEFAULT_FILTERS,
  items: [],
  nextBefore: null,
  more: "idle",
};

/** Whether a rating still belongs in the list once its status has changed. */
export function matchesFilters(
  item: Pick<FeedbackSummary, "status" | "rating">,
  filters: CorrectionFilters,
): boolean {
  return (
    (filters.status === "all" || item.status === filters.status) &&
    (filters.rating === "all" || item.rating === filters.rating)
  );
}

export type ListAction =
  | { type: "filters"; filters: CorrectionFilters }
  | { type: "retry" }
  | {
      type: "loaded";
      filters: CorrectionFilters;
      items: FeedbackListItem[];
      nextBefore: string | null;
    }
  | { type: "failed"; filters: CorrectionFilters }
  | { type: "moreStart" }
  | {
      type: "moreLoaded";
      filters: CorrectionFilters;
      items: FeedbackListItem[];
      nextBefore: string | null;
    }
  | { type: "moreFailed"; filters: CorrectionFilters }
  /** A correction's status changed on the server: the list follows. */
  | { type: "statusChanged"; summary: FeedbackSummary };

const sameFilters = (a: CorrectionFilters, b: CorrectionFilters) =>
  a.status === b.status && a.rating === b.rating;

export function listReducer(state: ListState, action: ListAction): ListState {
  switch (action.type) {
    case "filters":
      return sameFilters(state.filters, action.filters)
        ? state
        : {
            phase: "loading",
            filters: action.filters,
            items: [],
            nextBefore: null,
            more: "idle",
          };
    case "retry":
      return {
        ...state,
        phase: "loading",
        items: [],
        nextBefore: null,
        more: "idle",
      };
    case "loaded":
      // The answer to a question asked under another filter is not this one's.
      return sameFilters(state.filters, action.filters)
        ? {
            ...state,
            phase: "ready",
            items: action.items,
            nextBefore: action.nextBefore,
            more: "idle",
          }
        : state;
    case "failed":
      return sameFilters(state.filters, action.filters)
        ? { ...state, phase: "failed" }
        : state;
    case "moreStart":
      return { ...state, more: "loading" };
    case "moreLoaded": {
      if (!sameFilters(state.filters, action.filters)) return state;
      // A page can repeat a rating that moved while it was read: once only.
      const have = new Set(state.items.map((item) => item.id));
      return {
        ...state,
        items: [
          ...state.items,
          ...action.items.filter((item) => !have.has(item.id)),
        ],
        nextBefore: action.nextBefore,
        more: "idle",
      };
    }
    case "moreFailed":
      return sameFilters(state.filters, action.filters)
        ? { ...state, more: "failed" }
        : state;
    case "statusChanged": {
      const { summary } = action;
      return {
        ...state,
        items: matchesFilters(summary, state.filters)
          ? state.items.map((item) =>
              item.id === summary.id
                ? { ...item, status: summary.status }
                : item,
            )
          : state.items.filter((item) => item.id !== summary.id),
      };
    }
  }
}

// ---------------------------------------------------------------------------
// The choice
// ---------------------------------------------------------------------------

/** Adds or takes off one id; past the maximum an id is not added. */
export function toggleSelection(
  selected: readonly string[],
  id: string,
  max: number = MAX_SELECTED,
): string[] {
  if (selected.includes(id)) return selected.filter((other) => other !== id);
  return selected.length >= max ? [...selected] : [...selected, id];
}

/** Keeps only the ids still in the list (a filter or a status change removed the others). */
export function pruneSelection(
  selected: readonly string[],
  items: readonly Pick<FeedbackListItem, "id">[],
): string[] {
  const listed = new Set(items.map((item) => item.id));
  return selected.filter((id) => listed.has(id));
}

/** The chosen ratings, as the list holds them, in the order they were chosen. */
export function chosen(
  selected: readonly string[],
  items: readonly FeedbackListItem[],
): FeedbackListItem[] {
  return selected.flatMap((id) => {
    const item = items.find((candidate) => candidate.id === id);
    return item ? [item] : [];
  });
}

/** Whether a rating can be what a suggestion reads: a «Mal» with what to say. */
export const isCorrection = (
  item: Pick<FeedbackListItem, "rating" | "expectedText">,
): boolean => item.rating === "bad" && !!item.expectedText?.trim();

// ---------------------------------------------------------------------------
// What each use of the choice needs
// ---------------------------------------------------------------------------

export type SuggestBlock =
  | "not_configured"
  | "none_selected"
  /** A «Bien» is among the chosen: it has nothing to correct. */
  | "only_corrections"
  | "prompt_not_loaded"
  /** The prompt changed elsewhere: it has to be read again first. */
  | "prompt_stale"
  /** There are unsaved changes in the editor: a suggestion saves a new draft over what is saved. */
  | "unsaved_prompt"
  | "busy";

/** Why «Sugerir un cambio» cannot begin, or null when it can. */
export function suggestBlock(input: {
  chosen: readonly FeedbackListItem[];
  editor: EditorState;
  configured: boolean;
  busy: boolean;
}): SuggestBlock | null {
  if (!input.configured) return "not_configured";
  if (input.busy) return "busy";
  if (input.chosen.length === 0) return "none_selected";
  if (!input.chosen.every(isCorrection)) return "only_corrections";
  if (input.editor.phase !== "ready" || !input.editor.view) {
    return "prompt_not_loaded";
  }
  if (input.editor.stale) return "prompt_stale";
  if (isDirty(input.editor)) return "unsaved_prompt";
  return null;
}

export type RerunBlock =
  "not_configured" | "none_selected" | "busy" | "running";

/** Why «Repetir con el borrador» cannot begin, or null when it can. */
export function rerunBlock(input: {
  chosen: readonly FeedbackListItem[];
  configured: boolean;
  busy: boolean;
  running: boolean;
}): RerunBlock | null {
  if (!input.configured) return "not_configured";
  if (input.running) return "running";
  if (input.busy) return "busy";
  if (input.chosen.length === 0) return "none_selected";
  return null;
}

/**
 * The repetition runs on the saved DRAFT, or on the live prompt when there is
 * no draft (the playground's own order); the screen says which, and that the
 * text in the editor box is not what is tried.
 */
export function rerunTarget(
  editor: EditorState,
): "draft" | "published" | "seed" | "unknown" {
  if (editor.phase !== "ready" || !editor.view) return "unknown";
  if (savedDraft(editor.view)) return "draft";
  if (editor.view.published) return "published";
  return "seed";
}

// ---------------------------------------------------------------------------
// What an answer of the suggestion route becomes
// ---------------------------------------------------------------------------

export type SuggestNoticeKey = KnownSuggestError | "unknown";

/** The tone each error is said in: what the person can do about it. */
export function suggestTone(key: SuggestNoticeKey): "warning" | "error" {
  switch (key) {
    case "stale":
    case "no_change":
    case "rate_limited":
    case "daily_cap":
    case "timeout":
    case "unknown":
    case "not_configured":
      return "warning";
    default:
      return "error";
  }
}

/**
 * An error after which the editor's view is out of date and must be read
 * again before anything is written: the prompt changed, or the call timed out
 * and the proposal may have been saved.
 */
export function suggestLeavesPromptStale(key: SuggestNoticeKey): boolean {
  return key === "stale" || key === "timeout" || key === "unknown";
}
