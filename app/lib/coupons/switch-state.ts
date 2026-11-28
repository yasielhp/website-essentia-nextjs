import { switchPress } from "./form-submit";

/**
 * What the state switch of a coupon's own page shows while it works, as a pure
 * reducer: whether it is saving, whether the question "switch it off?" is
 * open, and why the last try failed. The component dispatches what happens;
 * what each thing does is here.
 *
 *  - A PRESS CLEARS THE LAST FAILURE. A failure from an earlier try stays on
 *    screen until something replaces it, and a new try that goes through must
 *    not leave the old "could not be completed" under a switch that now works.
 *  - TURNING OFF ASKS FIRST, turning on writes at once (`switchPress`).
 *  - A FAILURE of the write sits inside the question while it is open (the
 *    dialog stays, ready to try again) and under the switch when there was no
 *    question (turning on); a success closes the question.
 *  - NOTHING IS PRESSED TWICE: a press while it is saving is ignored.
 */

export type SwitchUi = {
  busy: boolean;
  asking: boolean;
  failure: string | null;
};

export const IDLE_SWITCH: SwitchUi = {
  busy: false,
  asking: false,
  failure: null,
};

export type SwitchEvent =
  /** The switch was pressed, the coupon being on or off right now. */
  | { type: "press"; isOn: boolean }
  /** The write was sent. */
  | { type: "started" }
  /** The write answered: `problem` is its words when it failed. */
  | { type: "settled"; problem: string | null }
  /** The question was answered "keep it on". */
  | { type: "cancel" };

export function reduceSwitch(ui: SwitchUi, event: SwitchEvent): SwitchUi {
  switch (event.type) {
    case "press":
      if (ui.busy) return ui;
      return switchPress(event.isOn) === "ask"
        ? { ...ui, asking: true, failure: null }
        : { ...ui, failure: null };
    case "started":
      return { ...ui, busy: true };
    case "settled":
      return event.problem === null
        ? { busy: false, asking: false, failure: null }
        : { ...ui, busy: false, failure: event.problem };
    case "cancel":
      return ui.busy ? ui : { ...ui, asking: false };
  }
}

/** Whether a press starts a write at once (turning ON) rather than asking first. */
export function pressWrites(isOn: boolean): boolean {
  return switchPress(isOn) === "write";
}
