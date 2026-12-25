/**
 * The dashboard's click and page-change cues, decided in one place.
 *
 * One delegated listener (`components/dashboard/interaction-sounds.tsx`) hands
 * every press and route change to this controller; no button carries its own
 * sound. The rules live here, apart from the DOM, so they can be tested:
 *
 * - a press sounds a beat later, so that the outcome of the same action
 *   (`lib/feedback`) can take its place: the result wins;
 * - a page change sounds only after a gesture of the person, and once: a link
 *   that already sounded, or an action that already said how it ended, adds
 *   nothing when the route moves.
 *
 * `data-sound="off"` on a control, or on anything around it, keeps it silent;
 * `data-sound="on"` makes something that is not a control sound like one (not
 * for a row that only changes page: the page change already sounds).
 */

export type ClickCue = "tap" | "toggle" | "select" | "navigate";

/** How long after a gesture a page change still counts as the person's. */
export const GESTURE_MS = 10_000;

export function createSoundController(deps: {
  play: (cue: ClickCue) => void;
  now: () => number;
  /** Runs `fn` after the current gesture is handled; returns its cancel. */
  defer: (fn: () => void) => () => void;
}) {
  let cancel: (() => void) | null = null;
  let gestureAt: number | null = null;
  /** Whether the last gesture already has a sound for where it leads. */
  let answered = false;

  function drop() {
    cancel?.();
    cancel = null;
  }

  return {
    /** A gesture of the person, with a cue or without one (Back, Enter). */
    gesture() {
      gestureAt = deps.now();
      answered = false;
    },
    press(cue: ClickCue) {
      // This press is the gesture's sound: a page change it leads to (a
      // button that pushes a route) adds no second one.
      drop();
      answered = true;
      cancel = deps.defer(() => {
        cancel = null;
        deps.play(cue);
      });
    },
    routeChanged() {
      if (answered || gestureAt === null) return;
      if (deps.now() - gestureAt > GESTURE_MS) return;
      answered = true;
      drop();
      deps.play("navigate");
    },
    /** A success or an error is about to sound: it replaces the press. */
    outcome() {
      answered = true;
      drop();
    },
  };
}

const CONTROLS = [
  "button",
  "a[href]",
  // What is pressable without being a control: a table row that opens a panel.
  "[data-sound]",
  "summary",
  "[role=button]",
  "[role=switch]",
  "[role=checkbox]",
  "[role=radio]",
  "[role=tab]",
  "[role=option]",
  "[role=menuitem]",
  "[role=menuitemradio]",
  "[role=menuitemcheckbox]",
  "input[type=checkbox]",
  "input[type=radio]",
  "input[type=button]",
  "input[type=submit]",
  "input[type=reset]",
].join(",");

const TEXT_ENTRY =
  "textarea, [contenteditable=true], input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=reset])";

/** The part of an element this file reads; a real `Element` satisfies it. */
export type PressTarget = {
  closest(selector: string): PressTarget | null;
  matches(selector: string): boolean;
  getAttribute(name: string): string | null;
};

/**
 * The cue a click deserves, or null for silence: not a control, a disabled or
 * excluded one, or the click the browser makes up when Enter is typed in a
 * field (nothing sounds while typing).
 */
export function cueForClick(input: {
  target: PressTarget;
  /** `MouseEvent.detail`: 0 for a keyboard or a made-up click. */
  detail: number;
  focused: PressTarget | null;
  /** Where the click leads, when it opens another page in this tab. */
  leavesPage: (link: PressTarget) => boolean;
}): ClickCue | null {
  const { target, detail, focused, leavesPage } = input;
  const control = target.closest(CONTROLS);
  if (!control) return null;
  if (control.matches(":disabled, [aria-disabled=true]")) return null;
  if (control.closest("[data-sound=off]")) return null;
  if (detail === 0 && focused?.matches(TEXT_ENTRY)) return null;

  const role = control.getAttribute("role");
  if (
    role === "switch" ||
    role === "checkbox" ||
    control.matches("input[type=checkbox]")
  )
    return "toggle";
  if (
    role === "tab" ||
    role === "radio" ||
    role === "option" ||
    control.matches("input[type=radio]")
  )
    return "select";
  if (control.matches("a[href]") && leavesPage(control)) return "navigate";
  return "tap";
}
