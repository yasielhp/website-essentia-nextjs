import { describe, expect, it } from "bun:test";
import {
  createSoundController,
  cueForClick,
  GESTURE_MS,
  type ClickCue,
  type PressTarget,
} from "./interaction-sounds";

function setup() {
  const played: ClickCue[] = [];
  let pending: (() => void) | null = null;
  let time = 1000;
  const sounds = createSoundController({
    play: (cue) => played.push(cue),
    now: () => time,
    defer: (fn) => {
      pending = fn;
      return () => {
        pending = null;
      };
    },
  });
  return {
    sounds,
    played,
    flush: () => {
      const fn = pending;
      pending = null;
      fn?.();
    },
    wait: (ms: number) => {
      time += ms;
    },
  };
}

describe("createSoundController", () => {
  it("sounds a press a beat later", () => {
    const { sounds, played, flush } = setup();
    sounds.gesture();
    sounds.press("tap");
    expect(played).toEqual([]);
    flush();
    expect(played).toEqual(["tap"]);
  });

  it("lets the outcome of the same action take the press's place", () => {
    const { sounds, played, flush } = setup();
    sounds.gesture();
    sounds.press("tap");
    sounds.outcome();
    flush();
    sounds.routeChanged();
    expect(played).toEqual([]);
  });

  it("adds nothing to a button that then changes the page", () => {
    const { sounds, played, flush } = setup();
    sounds.gesture();
    sounds.press("tap");
    flush();
    sounds.routeChanged();
    expect(played).toEqual(["tap"]);
  });

  it("sounds a page change once, and only after a gesture", () => {
    const { sounds, played, flush, wait } = setup();
    // A redirect on load: nobody pressed anything.
    sounds.routeChanged();
    expect(played).toEqual([]);
    // A row of a table: not a control, so only the page change.
    sounds.gesture();
    sounds.routeChanged();
    sounds.routeChanged();
    expect(played).toEqual(["navigate"]);
    // A link already sounded when it was pressed.
    sounds.gesture();
    sounds.press("navigate");
    flush();
    sounds.routeChanged();
    expect(played).toEqual(["navigate", "navigate"]);
    // Long after the gesture, the change is not the person's.
    sounds.gesture();
    wait(GESTURE_MS + 1);
    sounds.routeChanged();
    expect(played).toHaveLength(2);
  });
});

/** An element reduced to what `cueForClick` asks of it. */
function element(
  matching: string[],
  attributes: Record<string, string> = {},
  ancestors: { off?: boolean } = {},
): PressTarget {
  const self: PressTarget = {
    closest: (selector) => {
      if (selector === "[data-sound=off]") return ancestors.off ? self : null;
      return matching.some((m) => selector.split(",").includes(m))
        ? self
        : null;
    },
    matches: (selector) =>
      matching.some((m) => selector.split(/, |,/).includes(m)),
    getAttribute: (name) => attributes[name] ?? null,
  };
  return self;
}

const cue = (
  target: PressTarget,
  extra: Partial<Parameters<typeof cueForClick>[0]> = {},
) =>
  cueForClick({
    target,
    detail: 1,
    focused: target,
    leavesPage: () => false,
    ...extra,
  });

describe("cueForClick", () => {
  it("gives each kind of control its cue", () => {
    expect(cue(element(["button"]))).toBe("tap");
    expect(cue(element(["button"], { role: "switch" }))).toBe("toggle");
    expect(cue(element(["input[type=checkbox]"]))).toBe("toggle");
    expect(cue(element(["button"], { role: "tab" }))).toBe("select");
    expect(cue(element(["a[href]"]))).toBe("tap");
    expect(cue(element(["a[href]"]), { leavesPage: () => true })).toBe(
      "navigate",
    );
  });

  it("is silent off a control, when disabled and when excluded", () => {
    expect(cue(element(["div"]))).toBeNull();
    expect(cue(element(["button", ":disabled"]))).toBeNull();
    expect(cue(element(["button", "[aria-disabled=true]"]))).toBeNull();
    expect(cue(element(["button"], {}, { off: true }))).toBeNull();
  });

  it("is silent for the click Enter makes up while typing", () => {
    const field = element(["textarea"]);
    expect(cue(element(["button"]), { detail: 0, focused: field })).toBeNull();
    // Enter or Space on the button itself is a press.
    const button = element(["button"]);
    expect(cue(button, { detail: 0 })).toBe("tap");
  });
});
