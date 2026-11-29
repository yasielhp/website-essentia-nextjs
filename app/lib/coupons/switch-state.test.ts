import { describe, expect, test } from "bun:test";
import {
  IDLE_SWITCH,
  pressWrites,
  reduceSwitch,
  type SwitchUi,
} from "./switch-state";

const press = (ui: SwitchUi, isOn: boolean) =>
  reduceSwitch(ui, { type: "press", isOn });

describe("pressing the switch", () => {
  test("turning OFF opens the question; turning ON writes at once", () => {
    expect(press(IDLE_SWITCH, true)).toEqual({
      busy: false,
      asking: true,
      failure: null,
    });
    expect(press(IDLE_SWITCH, false)).toEqual(IDLE_SWITCH);
    expect(pressWrites(false)).toBe(true);
    expect(pressWrites(true)).toBe(false);
  });

  test("a press clears the failure of the try before it, whichever way it goes", () => {
    const failed: SwitchUi = { busy: false, asking: false, failure: "Nope" };
    expect(press(failed, false).failure).toBeNull();
    expect(press(failed, true).failure).toBeNull();
  });

  test("a press while it is saving is ignored", () => {
    const busy: SwitchUi = { busy: true, asking: false, failure: "old" };
    expect(press(busy, true)).toBe(busy);
    expect(press(busy, false)).toBe(busy);
  });
});

describe("what a write's answer does", () => {
  test("it saving, then succeeding: back to idle and the question closed", () => {
    let ui = press(IDLE_SWITCH, true);
    ui = reduceSwitch(ui, { type: "started" });
    expect(ui.busy).toBe(true);
    ui = reduceSwitch(ui, { type: "settled", problem: null });
    expect(ui).toEqual(IDLE_SWITCH);
  });

  test("a failure while the question is open stays inside it, ready to try again", () => {
    let ui = press(IDLE_SWITCH, true);
    ui = reduceSwitch(ui, { type: "started" });
    ui = reduceSwitch(ui, { type: "settled", problem: "Could not" });
    expect(ui).toEqual({ busy: false, asking: true, failure: "Could not" });
  });

  test("a failure of turning ON (no question) is a failure under the switch", () => {
    let ui = press(IDLE_SWITCH, false);
    ui = reduceSwitch(ui, { type: "started" });
    ui = reduceSwitch(ui, { type: "settled", problem: "Could not" });
    expect(ui).toEqual({ busy: false, asking: false, failure: "Could not" });
  });

  test("the next press, after a failure, starts clean", () => {
    let ui: SwitchUi = { busy: false, asking: true, failure: "Could not" };
    ui = press(ui, false);
    expect(ui.failure).toBeNull();
  });

  test("'keep it on' closes the question, but not while it is saving", () => {
    expect(
      reduceSwitch(
        { busy: false, asking: true, failure: null },
        { type: "cancel" },
      ).asking,
    ).toBe(false);
    const busy: SwitchUi = { busy: true, asking: true, failure: null };
    expect(reduceSwitch(busy, { type: "cancel" })).toBe(busy);
  });
});
